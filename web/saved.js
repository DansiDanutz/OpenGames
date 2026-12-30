/* Makes one page of a saved game, with its scripts, styles and pictures inside. Used without internet only.
   A file counts when its address stands in the code as plain text, such as './art/ship.webp'. */
const saved = (path) => caches.match(path, { ignoreVary: true });
const HERE = 'https://game.invalid';
const pathOf = (address, from) => { const url = new URL(address, HERE + from); return url.origin === HERE ? url.pathname : null; };
const IMPORT = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{0,2}\/[^"'\s]+)\2/g;
const FILE = /(["'(])([^"'()\s]+\.(?:svg|png|webp|jpg|woff2|mp3|ogg|json))(?=["')])/g;
const STYLE = /@import\s+(?:url\()?["']?([^"')\s]+)["']?\)?\s*;/g;

const dataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});
async function textOf(path) {
  const file = path && await saved(path);
  if (!file) throw new Error('This game is not saved on this phone yet.');
  return file.text();
}
async function replaceAll(text, pattern, change) {
  const found = await Promise.all([...text.matchAll(pattern)].map(change));
  let next = 0;
  return text.replace(pattern, (whole) => found[next++] ?? whole);
}
const withFiles = (text, from) => replaceAll(text, FILE, async ([, open, address]) => {
  const path = /^data:/.test(address) ? null : pathOf(address, from), file = path && await saved(path);
  return file ? open + await dataUrl(await file.blob()) : null;
});
async function styleOf(path) {
  const whole = await replaceAll(await textOf(path), STYLE, ([, address]) => styleOf(pathOf(address, path)));
  return withFiles(whole, path);
}

/* The app on a phone has every file inside it and saves none. On an iPhone the question alone once never got an answer. */
export async function isSaved(game) { return !document.documentElement.dataset.app && 'caches' in globalThis && Boolean(await saved(`/table/${game.id}/${game.page}`)); }

export async function wholePage(game) {
  const home = `/table/${game.id}/${game.page}`, page = new DOMParser().parseFromString(await textOf(home), 'text/html');
  const modules = new Map();
  /* A module gets a name instead of an address, and an import map says where it is. */
  async function add(path) {
    if (modules.has(path)) return;
    modules.set(path, null);
    const text = await textOf(path), uses = new Set();
    // An address that is only in a comment, as an example, has no file and stays as it is.
    const named = await replaceAll(text, IMPORT, async ([, before, quote, address]) => {
      const file = pathOf(address, path);
      if (!file || !(await saved(file))) return null;
      uses.add(file);
      return `${before}${quote}@${file}${quote}`;
    });
    modules.set(path, await dataUrl(new Blob([await withFiles(named, home)], { type: 'text/javascript;charset=utf-8' })));
    await Promise.all([...uses].map(add));
  }
  for (const link of page.querySelectorAll('link[rel=modulepreload]')) link.remove();   // everything is inside already
  const inline = (text) => text.replace(/<\/(script)/gi, '<\\/$1');
  for (const script of page.querySelectorAll('script[src]')) {
    const path = pathOf(script.getAttribute('src'), home);
    script.removeAttribute('src');
    if (script.type === 'module') { await add(path); script.textContent = `import ${JSON.stringify(`@${path}`)};`; } else script.textContent = inline(await textOf(path));
  }
  for (const link of page.querySelectorAll('link[rel=stylesheet]')) {
    const style = page.createElement('style');
    style.textContent = await styleOf(pathOf(link.getAttribute('href'), home));
    link.replaceWith(style);
  }
  for (const image of page.querySelectorAll('img[src]')) {
    const file = await saved(pathOf(image.getAttribute('src'), home));
    if (file) image.src = await dataUrl(await file.blob());
  }
  const map = page.createElement('script');
  map.type = 'importmap';
  map.textContent = inline(JSON.stringify({ imports: Object.fromEntries([...modules].map(([path, url]) => [`@${path}`, url])) }));
  const first = page.querySelector('script');              // web/game.js, which runs before anything else
  first.after(map);
  if (language.now === 'ro') { const words = page.createElement('script'); words.textContent = inline(await textOf('/web/words-ro.js')); first.after(words); }
  return `<!doctype html>${page.documentElement.outerHTML}`;
}
