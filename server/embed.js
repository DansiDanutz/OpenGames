/* One website may show OpenGames inside its own pages: EMBED_ORIGIN, such as https://world.example.org. Without it nobody
   may. A browser asks every page around a frame, so the frames of the games have to name that website too. */
const ORIGIN = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/;

export function readEmbedOrigin(text) {
  if (!text) return null;
  if (!ORIGIN.test(text)) throw new Error('EMBED_ORIGIN must be one https address without a path, such as https://world.example.org');
  return text;
}
const EMBED_ORIGIN = readEmbedOrigin(process.env.EMBED_ORIGIN);

/* The same rules, with that website let in. */
export function letIn(policy, origin = EMBED_ORIGIN) {
  if (!origin) return policy;
  return policy.replace("frame-ancestors 'none'", `frame-ancestors ${origin}`).replace("frame-ancestors 'self'", `frame-ancestors 'self' ${origin}`);
}
