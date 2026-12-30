# OpenGames

**No more middleman.** Open-source games for two players, who connect straight to each other. Or play alone against the computer, also without internet.

Ten games in 3D, with sound: Shikaku, Gemhold, Avioane & Bărcuțe, Thin Ice, Supernova, Flipside, Starfall, Țintar, Checkers and Frog Bluff. An account is optional and there are no payments. Nothing of value can be won; a place on a leaderboard is all there is.

## Play in a browser or on a phone
The match server also serves the app at `/play`: the same games, against the same players. It can be installed on a phone or computer (**Install the app**; on an iPhone, Share and *Add to Home Screen*). Somebody who came by an invite is offered the app after a match, on a phone and not again for a week after **Not now** (`web/install.js`); on an iPhone the card shows the steps, because no website can start them there. Nobody has to sign in: the player's name and key stay in that browser, so they are the same player next time. Another browser or a cleared one is a new player, unless they sign in. An invite holds a link that opens the match, and it waits ten minutes even when the phone shows WhatsApp. An invite that is too old opens a new game with the same rules, ready to be sent back. **All games** opens the list of every game over whatever is open, also during a match and in a live room; a match that is running is left only after a yes (`web/lobby.js`).

**From the invite to the first move.** The page of an invite carries the name and the picture of its game, and a small first script (`web/first.js`) shows it before the rest of the code is there. While the friend reads it, the page already fetches the game (`warmGame` in `web/desk.js`) and opens its line to the match server, which says nothing to anybody until **Play** is tapped. Whoever sent the invite fetches the game when they are back on the page. A live room does the same with its table (`prepare` in `live/client/table-frame.js`). Somebody who closes the page, for example the browser inside a chat, and taps the same invite again gets the same seat. `test/start.e2e.js` goes this way on simulated phones.

**Told when the friend arrives.** In a game's room at `/play` and for the host of a live room, **Tell me when my friend arrives** asks the browser for notifications. Then the room waits up to twelve hours, the host hears when the friend taps the invite, and the first match starts when the host looks at the page, so nobody loses a race while in a chat. A player in another app also hears when the other one wants a rematch. The server sends this with Web Push (`server/push.js`) through the service of the browser's maker, sealed for that browser only, at most once a minute. A small worker shows it (`web/alerts-sw.js`), apart from the one that saves the app, so turning it on does not wait for 2 MB. The address of the browser stays in memory with the room and is never written down. It is on when `DATA_DIR` and `PLAY_DOMAIN` are set; the server's key is made once in `DATA_DIR/push.json`. Keep that file private; when it is lost, browsers sign up again by themselves the next time. An iPhone offers notifications only to an app on its Home Screen. The Mac, Windows and Android apps have none yet.

**Rematch.** While both are in the room, **Play again** is one tap for each. When the other one has left, **Rematch on WhatsApp** opens a new room with the same rules and WhatsApp with the invite, in one tap where the browser allows it; after a match against the computer the same button is a challenge. While both are still there it sends the result with a link to the game. The player always picks the friend and sends the message; the server sends nothing on WhatsApp.

**Without internet.** The first visit saves the whole app on the phone (`web/sw.js`, about 2 MB; later only what is new). After that `/play` opens in an airplane too. Every game can be played against the computer, Hot Chestnuts against bots, and all games for two but Shikaku by **Two on this phone**: the board changes to the player whose turn it is, and in Avioane & Bărcuțe and Frog Bluff it is covered while the phone changes hands. Shikaku is a race on one board, so two people cannot share a phone for it. Saving starts once the list of games or the first game is there, so it never holds up a game somebody was just invited to. With internet the server is always asked first. A browser gives no saved files to a sandboxed frame, so `web/saved.js` puts a game into one page for `web/frame.html`, which locks it in the same way. A picture or sound of a game is found when its address stands in the code as plain text, such as `'./art/ship.webp'`; one that is put together while the game runs is missing without internet.

**Two phones without internet.** The app for Android phones (`android/`) has **Find nearby phones**. Both people open it and tap that button; each phone then shows the other's name, one taps it, and the other reads the rules and accepts. It works in airplane mode with Bluetooth on, and phones need not be paired in the settings. All ten games work, never ranked. A phone can only be found while that screen is open, and by anybody near it, who then reads the name of the player. The line is not encrypted, but every move is signed as always. When it is cut the two find each other again for three minutes. A website cannot do this, so it is not in the browser. Both phones need the same version of the app. The app for the iPhone (`ios/`) can do it too, but has not been tried on real phones yet; between an iPhone and an Android phone the iPhone has to be the one that taps the name.

**Shikaku Quest.** `/quest` is Shikaku for one person, after Shikaku: Puzzle Quest by DansiDanutz: 12 worlds with 108 boards, a board of the day with a streak, endless boards, hints and stars. It uses the rules and the look of `games/shikaku` and also works without internet. What is solved stays in the browser. `node tools/build-quest.js` makes the boards again; `web/quest-levels.js` says how hard each one is.

A game runs in a sandboxed frame with an origin of its own and no network. The tests try to get out of it in Chrome and WebKit: other addresses, the window around it, frames of its own, WebRTC. One thing the rules of browsers leave open is a hint to look up or connect to an address (`dns-prefetch`, `preconnect`); reading every game before it is approved covers that. Firefox is not tested. An invite link only asks; nobody is connected before **Join**.

## Languages
The site speaks English and Romanian: the pages, the games with their rules, the live rooms and the WhatsApp invites. The phone's own language decides; the button **RO** / **EN** changes it, and the choice stays in that browser. A friend who opens an invite sees it in the language of their own phone; only the message and its preview are in the sender's.

The code says everything in English. `lang/ro/*.json` gives the Romanian for each text, and `lang/page.js` puts it on the page before anybody sees it, also inside a game's frame and without internet. The files of a game do not change for this, so players with different languages can meet. A text that is not in the list is shown in English. `node tools/words.js` names what is missing, and `test/language.test.js` fails when a game of the library has no Romanian rules. The pages without scripts are translated by the server (`server/lang.js`); they have no cookie, so a chosen language stands in their links (`?lang=ro`). The Mac and Windows apps are in English only. To leave a language out, take it out of `LANGUAGES` in `lang/translate.js`.

## Live rooms
`/live` on the server's address, or **Play as a group** in a game's room at `/play`: up to six people in a room, bots for the empty places, and one link for WhatsApp. The first person in is the host: chooses the game and its options, how many people and bots there are, and stops a round, at any time. A lost line or a reloaded page gets its seat back for 45 seconds. A room waits an hour for people who are in a chat, and whoever opened it is the host again when they come back. The link names the game as well, so it opens the right one even when the room is gone, and WhatsApp shows that game's picture under it.

| Game | In a live room |
| --- | --- |
| POC! Hot Chestnuts | up to six in one arena, 30 steps a second, only here |
| Shikaku | up to six solve the same board |
| All other games | two play, the winner stays, the others take turns |

Here the server runs the game and everybody trusts it: it knows both hidden fleets, and moves are not signed. `/play` and the app stay player to player. The games in `games/` are used as they are; `live/server/pages.js` names the few lines that differ. After a change in `live/client` or `live/shared`: `pnpm live`.

**Leaderboards.** A round counts on the same leaderboard as a match on `/play`; Hot Chestnuts has one of its own. Everybody chooses it when they enter (ticked at first, as on `/play`), and the menu says before a round whose results count.

- **Who:** at least two people who chose it and were there when the round began. Their device proves its key, the one from `/play`, so an account has one rating everywhere and nobody needs one. Bots and late arrivals play along and never count.
- **Groups:** the winner has beaten each of the others; nothing is said about the others among themselves. The whole round moves about as much rating as one match for two, so a bigger group is not a faster way up. When a bot wins, nothing changes. Who does nothing in a round still loses it, but only once in a row, so a page left open does not keep losing.
- **Not against yourself:** two devices of one account or two people on one internet connection do not count against each other, and two people count five times a day per game, rounds and matches together.
- **Leaving:** a round somebody leaves, or the host stops, costs no rating. It counts as unfinished for that person, and for one who stayed away or kept the host waiting for a minute. Whoever leaves more than one in five is not shown.

`live/server/stake.js` holds these rules and `server/leaderboard.js` the numbers. The table `live` in `leaderboard.db` says what every round changed: `node server/undo-live.js <leaderboard.db>` makes a copy of the file and takes all of it back. Run it with the server stopped. An older server simply ignores that table.

## Try it
```sh
pnpm install
pnpm demo        # a match server and two windows on one computer
```
`pnpm start` opens one window. `OPENGAMES_SERVER=wss://...` picks the match server; `pnpm server` runs one.

## A match
The player who starts a match chooses the rules: the board, easy or hard, heads-up, best of three or best of five, and whether it is ranked. The other player reads those rules and how to win, and accepts them or leaves. Only then do the computers make the board.

| Game | Boards | Easy | Hard |
|---|---|---|---|
| Shikaku | 5, 6, 8, 10 | small blocks, wrong ones are marked | bigger blocks, nothing is marked |
| Gemhold | 5, 6, 7, 10 | open field | rocks on the field |
| Avioane & Bărcuțe | 8, 10, 12 | a miss beside a piece is "near" | a miss is only a miss |

1. The match server pairs two players who have the same version of a game. A player opens a game first; its room is open at once, and one tap puts the invite into WhatsApp. WhatsApp shows the game's picture under it. The link carries the code, the rules and the host's name, so the friend reads them and starts with one tap. A room lasts for as many matches as the two like (12 hours at most) and outlives a lost connection: the two are introduced again, the host sends what the guest missed, and the match goes on. A page that a phone threw away in the middle takes up the same match when it comes back within ten minutes. So does a match alone. What only a page knows, such as the hidden fleet in Avioane or the blocks in Shikaku, it gives to the app to `keep` in that tab; it is never sent to the other player.
2. The two computers try a direct connection. If that fails, or a player hides their address, the server passes the messages on.
3. Each player commits to a secret, then both reveal it. Together the secrets make the seed, so neither player can choose the board.
4. Every move is signed by its player and checked by the game's rules on both computers. The rules the players agreed on are part of what they sign. The moves form a signed chain, so a referee can replay the match.
5. In a best of three or five the players change seats after every game. When the same two play again, the one who went second goes first.

**Leaderboards.** Each game has one. After a ranked match the signed moves go to the match server, which replays the whole match before it changes any rating (Elo, from 1200). It accepts only the two players it introduced. Two players can rank against each other five times a day, and not from the same internet address. Players who leave more than one match in five are not shown.

Two more leaderboards are for everybody, on `/players` and behind “All players” in the app. The one of all games adds up the ranked results of every game: a win gives 3, a draw 1, a loss nothing (`overall` in `server/leaderboard.js`). The one of daily missions counts the missions of the last seven days, at most four a day, for signed-in players only, because the points of a guest stay on the device (`missions` in `server/accounts.js`). Missions are told by the player's device and are not checked like a ranked match. Both are worked out from what is stored already, so there are no new tables.

## Earning
A creator may add `creator.json` to their game: a page where players can support them and one sponsor line (`.claude/skills/grow-game`). OpenGames takes nothing and never handles money. A line is text with an https page, marked “Sponsor”, on the game's card only, never inside a match. The app asks before it opens the browser, and counts nothing. Not allowed: gambling, crypto, adult content, alcohol, tobacco, loans, politics. The maintainers may refuse or remove a line.

**Points.** Apart from the rating, every finished game brings points on `/play`, in the app and in the live rooms: more for a win, and most against another person. A bigger number of points is a higher level. Three missions a day, the same for everybody, bring a bonus, and so does the first game of the day with another person. Days in a row add a little, and one day off in seven does not end them. Two people on one phone play for the points of its owner, the first player. A board of Shikaku Quest counts as a game of Shikaku the first time it is solved, with hints as a draw; its own score and streak are apart from this. Giving up, or only having the page open, brings nothing. Points cannot be bought or lost and are worth nothing but fun. The rules are in `app/shell/progress.js`.

Without an account points stay on the device and are never sent anywhere. With one they follow the player: points, level, missions and days in a row are the same on every device. A game counts on the device first, also without internet, and goes to the server later (`app/shell/points.js`). Every device numbers what it tells, so nothing counts twice when an answer gets lost. What a device had before signing in comes on top once, and a mission brings its bonus once a day per account, so points shown offline on a second device can become a little fewer when both had done the same mission. Signing out leaves the points with the account; deleting the account leaves a copy on that device only. The server keeps the sum and the last 14 days in the tables `points` and `books` of `accounts.db`, not the games. An older server ignores those tables, so going back is safe, and points earned meanwhile are told later.

Anybody can change their own points, so they are never compared with those of others.

## Alone
**Play alone** uses the same boards and rules against the game's own bot. Nothing is sent anywhere, and it is never ranked. The easy bots are careless on purpose. In Shikaku the bot is slowed to about the pace of a person.

## Make a game
Clone this repository and ask your assistant to **make a game**, then to **publish my game**: the skills in `.claude/skills` do the rest (`AGENTS.md` for other assistants). By hand: `node tools/new-game.js my-game "My Game" my-github-name`.

A game is a folder with `game.json`, `rules.js`, an icon and a page. Games are for two players, or one against the bot.

- `rules.js` exports `setup`, `move`, `result`, `bot` and optionally `view` and `pace`. `bot` is also the opponent of a person who plays alone; it gets only what a player in its seat may see. Rules must give the same answer on every computer: no time, no random numbers of their own, no imports. See `kit/engine.js`.
- `game.json` lists `options` (what a host may choose) and `howto` (the rules the other player reads).
- `kit/board3d.js` draws a 3D board with light, effects and the pointer; `kit/scenery.js` paints the places around it, and surfaces such as wood and marble, in code; `kit/sound.js` makes sound effects; `kit/table.css` is the common look. `kit/turns.js` with `kit/turns.css` is a whole page for games where two players take turns, made for a thumb on a phone. Keep the keyboard and the text for screen readers working.
- Treat the other player's name as untrusted text: use `textContent`, never `innerHTML`.
- A game page has no network, files, camera or other permissions. Its only way out is the message port in `kit/ui.js`.

`node kit/check.js games/my-game` plays every combination of options with your `bot` on two engines and refuses the game if they ever disagree. The rules run in a program of their own that cannot write, start programs or read other files. It is a first filter, not a judge: a person reads every game, and `node tools/approve.js my-game` then records its exact files in `library.lock.json`. An installed app plays only those.

`kit/three.js` is three.js (MIT), built by `pnpm kit`.

## Run a match server
```sh
DATA_DIR=/var/lib/opengames STUN_PORT=3478 HOST=0.0.0.0 PORT=4310 TRUST_PROXY=1 node server/main.js
```
Or use `deploy/`: `PLAY_DOMAIN=play.example.org docker compose -f deploy/compose.yml up -d --build` runs the server behind Caddy, which gets the certificate. Open ports 80, 443 and 3478/udp. If Traefik already owns those ports, use `deploy/install-traefik.sh` instead.

Node 26 or newer. Put a proxy with TLS in front of it, so players use `wss://`. `TRUST_PROXY` is the number of proxies in front; leave it at 0 without one, or anybody can pretend to be another address. `STUN_PORT` (UDP, not behind the proxy) lets players find a direct connection over the internet. Without `DATA_DIR` there are no leaderboards and no counts. Back up `leaderboard.db` and `stats.db`. `GET /health` answers when the server is up. On one computer, 3000 players sent 5,850 messages a second through the server with none lost (99% under 30 ms, 95 MB of memory).

The server also has public pages without scripts: `/` (the games), `/games/<id>` (a page to share), `/creators` (how to start) and `/creators/<author>` (a dashboard with matches per day). For play it keeps one number per game and day, nothing about players. A match counts when two players at different addresses stay for a minute, at most 20 a day per address and game; play against the computer is never counted. Visits are counted the same way: each time `/`, `/play`, `/creators` or a `/games/<id>` page is shown adds one to that page's number for the UTC day. No address, browser, cookie or anything else about the visitor is kept.

## Sign-in
Optional, with Google or with an email code; each is offered only when it is set up. With Google the page leaves for Google and comes back (no script of Google runs here); only addresses Google itself is in charge of count, and only the device that left can use what comes back. The Mac and Windows apps offer the email code only. With a code the player types an email address and the six digits sent to it. The device then stays signed in, and all devices of an account share a name, a rating and points. There are no passwords or cookies: every request is signed with the device's own key. The server keeps the address, the name, the public keys of the devices and the points, until the player deletes the account. It is off unless `PRIVACY_CONTACT` and `PLAY_DOMAIN` are set, with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (redirect address `https://<PLAY_DOMAIN>/account/google`), or `RESEND_API_KEY` and `MAIL_FROM`, or both; then `/privacy` is shown too, which the operator has to read and answer for. Back up `accounts.db` and keep it private. A server sends at most 90 codes a day, so many requests can use them up. With `deploy/compose.traefik.yml`, put these settings in a file only you can read and set `MAIL_ENV` to its path.

**Admin view.** `ADMIN_EMAILS` (addresses separated by commas; empty means nobody) names the accounts that see **Admin** in the Account panel of the browser app: visits per day and page for 30 days, matches per game, the number of accounts and ranked players, and public facts from GitHub (stars, forks, watchers, open and recently merged pull requests). The server checks the address on every signed request, so removing it from the list is enough. An address that is not valid stops the server. GitHub is read without a token, at most every ten minutes; when it fails, the rest is still shown. The Mac and Windows apps do not show the admin view.

## Build the app
```sh
pnpm pack-app --server wss://play.example.org --stun stun:play.example.org:3478
```
The server is built in. The packed app checks its own files, cannot be run as plain Node or debugged, and plays approved games only. Without a signing identity (`CSC_NAME`) it is signed for this computer only. To publish on a Mac, set `CSC_NAME` (a Developer ID) and `APPLE_KEYCHAIN_PROFILE` (a notarytool profile). Windows needs a certificate of its own.

For Android phones, 10 or newer: `pnpm pack-android --server wss://play.example.org --stun-port 3478`, with a JDK and the Android SDK (`ANDROID_HOME`). It puts the pages of `/play` into one file, `dist/OpenGames-<version>.apk`, with no libraries and no Gradle. The first build makes a key in `~/.android`; a phone takes an update only from the same key, so keep it. Players get it from `/android` on the site, which links to `OpenGames.apk` of the latest release on GitHub: raise the version, build, and attach the file under that name. After every change of a game or of `kit/` publish a new app: until then the old one cannot meet players of the website in those games, and says so. `app/shell/nearby.js` is the match between two phones, `android/src` finds them (Bluetooth Low Energy, an L2CAP channel).

For the iPhone and iPad, iOS 17 or newer: `pnpm pack-ios --server wss://play.example.org --stun-port 3478` puts the pages of `/play` into `dist/ios/site`, and `ios/OpenGames.xcodeproj` builds the app around them, with no libraries; `--archive --team <id>` makes the build for the App Store. The pages are inside the app and have an address of their own (`opengames://`), because an iPhone does not let an app answer for `https`; only what needs the server is asked from it, and the rooms for a group are the server's newest page. There is no sign-in in this app. The tests in `ios/Tests` play in the simulator, on GitHub's Macs with every pull request.

## Known limits
- **Hidden cards:** both computers know the whole position, so a cheater can look at secret hands. A game can avoid this as Avioane & Bărcuțe does: each fleet stays on its own computer under a seal and is checked at the end. A player who will not answer or show the fleet can only end the match without a result.
- **Computer help:** a program can solve a puzzle for a player. That is one reason nothing of value can be won.
- **The host** puts moves in order, so it has a small advantage when both finish at almost the same moment, and it can ignore the other player's moves. Neither computer can prove that.
- **Choosing a board by leaving:** the host learns the board a moment before the guest does. A changed host could leave before the first move until it likes the board; that is not counted against it. The server only limits how many players one address meets in a minute.
- **Matchmaking:** somebody with many addresses can still get in the way of random matches. Invite codes are not affected.
- **Leaving:** a lost connection costs nobody any rating. It is counted for both players of a ranked match, because the server cannot know who left.
- **A friend as host:** the host of a live room who only watches can stop a round for somebody who is losing. That costs the other player the win, but no rating.
- **Several computers:** somebody with two internet connections can play against themselves. The daily limit and the rating keep that slow, not impossible.
- **Gemhold 5 × 5 and 6 × 6, hard:** the player who goes second wins about 60% of bot matches. Seats change in a best of three or five, and in the next match of the same two.
- **Flipside 8 × 8:** the player who goes second wins about 59% of bot matches. Seats change here too.
- **Names** are not unique. Do not use one to decide who somebody is.
- **Very slow graphics:** games lower their own detail, but they need WebGL 2.

## Tests
`pnpm test` (engine, languages, series, session, live rooms and their leaderboards, nearby phones, server, notifications, site, visits, admin, github, leaderboard, network, check), `pnpm test:app` (real windows, a phone's screen in Chrome, the same with the server switched off, two nearby phones with a Bluetooth of the test's own, and two friends with notifications and rematches; `node test/web.e2e.js webkit` and `node test/live.e2e.js webkit` for an iPhone's), `node test/packed.e2e.js <program>` (the packed app), `pnpm check`.

## Licenses
The app and server: AGPL-3.0. The game kit (`kit/`) and the games: MIT. The pictures of the games in `server/covers` are taken from real matches by `tools/make-covers.js`. three.js: MIT. The Gabarito and Figtree letters: SIL Open Font License, `app/shell/letters/OFL.txt`.
