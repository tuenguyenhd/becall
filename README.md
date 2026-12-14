# BeCall

**Call the market. Prove you are good.**

BeCall is a native Android game for the Solana Seeker. You pick **▲ Up** or **▼ Down** on a real Solana token, hold the button to set your confidence, and the real price decides. Your calls are written to Solana devnet, so your record can be checked in an explorer. No money is at stake: you play for EXP, levels, streaks and a place on the weekly board.

<p>
  <img src="docs/screens/lobby.png" width="200" alt="Home: Quick Duel and today's missions" />
  <img src="docs/screens/daily-call-onchain.png" width="200" alt="Daily Call signed on-chain" />
  <img src="docs/screens/duel.png" width="200" alt="Quick Duel" />
  <img src="docs/screens/ask-gecko.png" width="200" alt="Ask Gecko with CoinGecko data" />
</p>

## Try it

1. Download the APK from the [latest release](https://github.com/tuenguyenhd/becall/releases/latest) and install it on a Seeker, an Android phone or an emulator.
2. Have a Solana wallet that supports Mobile Wallet Adapter (Seeker's built-in wallet, Phantom, Solflare, or [fakewallet](https://github.com/solana-mobile/mobile-wallet-adapter) on an emulator).
3. Open BeCall and tap **Connect**: one approval signs you in (Sign in with Solana). New wallets get a little devnet SOL automatically so they can sign calls.
4. A four-page intro and five warm-up rounds on real past prices teach the game in about a minute. Then **Today's missions** on Home walks you through every mode.

The app talks to the hosted backend; you need no keys to try it.

## What you can do

| Mode | Length | What happens |
|---|---|---|
| **Daily Call** | 24 h | One trending Solana token a day, picked from CoinGecko on-chain data. Your wallet signs the call as a memo on devnet. Keeps your streak alive. |
| **Lightning** | 5 min | Same token, quick result, 5 a day. No wallet step: BeCall anchors the record on devnet for you. |
| **Quick Duel** | 3 min | Up or Down against another player, picks hidden until both lock. If nobody is waiting, play Gecko Bot. |
| **Big Move** | 1 h | Opens when a token moves sharply. Chase it or fade it. |
| **Ask Gecko** | - | Ask about any Solana token. Answers use live CoinGecko data and show price cards and charts. Information, not advice. |
| **Friends** | - | Connect with players you were matched against, send quick-chat phrases, challenge them to a duel. Text chat only after both players opt in. |
| **Punch-off** | 30 s | Tap a friend's face to challenge them to a boxing mini-game: block the wind-up, punch the opening. Both phones play the same round from the same bell and see each other's health drop live; the server keeps score. Playing alone? Spar with Gecko Bot. Fight as a Solana meme mascot (BONK, WIF, POPCAT…). |

**Scoring.** A right call earns about +100 EXP × confidence on the Daily Call, more (up to 3×) when most players picked the other side and less (down to 0.6×) when you followed the crowd. A wrong call costs −40 / −160 / −360 at 1x / 2x / 3x, so 3x only pays if you are right more often than not. Big Move pays 0.4× and Lightning and duels 0.2× of those amounts. Beating an opponent who picked the other side adds +50 for a player or +20 for Gecko Bot. Moves under 0.05% are a push. The full rules are in the app under **Calls › How scoring works**.

**Gecko Bot** is always labelled as a bot and picks by published rules: in a duel it always takes the other side of your pick, so every bot duel has a winner; on Lightning calls it follows the token's last 15-minute move. It never pretends to be a player.

## How CoinGecko API is used

CoinGecko data is the game board: it picks the token, fills every card, settles every call and powers Ask Gecko. All calls go through the backend, which holds the Pro API key; the app never sees it. Every screen that shows CoinGecko data carries the attribution "On-chain data provided by GeckoTerminal · Powered by CoinGecko API".

| Endpoint (Pro API) | Used for |
|---|---|
| `/onchain/networks/solana/trending_pools` | Picking the Daily Call token (with liquidity, holder and stablecoin filters) |
| `/onchain/networks/solana/tokens/{address}` and `/tokens/{address}/info` | Token card: name, image, price, top pools, holders and top-10 concentration |
| `/onchain/networks/solana/tokens/multi/{addresses}` | Prices for the duel token list and Ask Gecko cards in one request |
| `/onchain/networks/solana/pools/{pool}` | Pool stats and short-term price change (Gecko Bot's rule) |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` and `/ohlcv/minute` | The 48-hour chart on the call card, 24-hour and 7-day charts in Ask Gecko, and the minute price at settlement |
| `/onchain/simple/networks/solana/token_price/{address}` | Opening and closing prices of calls and duels (uncached at settlement) |
| `/onchain/pools/megafilter` | Finding sharp moves for Big Move |
| `/onchain/search/pools` | Ask Gecko: finding the token a player asks about |
| `/coins/markets` (solana-ecosystem) and `/coins/list?include_platform=true` | The Quick Duel token list (large, liquid Solana tokens) |
| `/coins/{id}/market_chart/range` | Warm-up rounds on real past prices |

## How Solana Mobile is used

- **Scaffolded** from the official template (`npx solana-mobile@latest create`), Expo / React Native, built as a native Android APK.
- **Sign in with Solana** through Mobile Wallet Adapter / Seeker Connect: one approval, verified on the backend.
- **Signing on-chain:** each Daily Call is a memo transaction on Solana devnet, signed by the player's wallet and verified by the backend. Lightning calls and duels are anchored by BeCall's own devnet key, and every receipt links to the explorer.
- **Seeker Genesis Token:** BeCall checks the Seeker Genesis Token on mainnet. Holders get a Verified badge and their own leaderboard tab. One token verifies one wallet.
- **Built for the phone:** hold-to-call with haptics at each confidence step, a daily reminder notification and result notifications.

## Fair play and safety

- No money, deposits or token stakes of any kind. EXP has no cash value. Not financial advice. BeCall is not affiliated with CoinGecko or with the meme coin projects whose mascots appear as fighters.
- Opening and closing prices come from the server, never from the app. Duel picks stay hidden until both are locked.
- Daily limits (5 Lightning calls, 10 duels, 10 Gecko questions), no EXP for an opponent who does not pick, and no opponent bonus after 3 duels with the same player in a day.
- Ask Gecko answers with data and says "information, not advice". It never asks for, and refuses to handle, seed phrases or private keys.
- Chat between players: connect only after a match, preset phrases by default, text only when both opt in and agree to the [chat rules](app/features/social/social-api.ts) (no links, addresses, phone numbers, seed phrases or scams). Report, block and delete are on every chat.

## Repository

| Folder | What it is |
|---|---|
| `app/` | Expo / React Native Android app |
| `backend/` | Cloudflare Worker (Hono) with D1: sign-in, CoinGecko proxy, calls, duels, settlement cron, Ask Gecko, social |
| `docs/screens/` | Screenshots |

## Setup

You need Node 20+, an Android SDK with JDK 17, and (for the backend) a Cloudflare account. Names of every setting are in [`.env.example`](.env.example).

**Backend**

```bash
cd backend
npm install
npx wrangler d1 create becall            # put the database id in wrangler.toml
npx wrangler d1 execute becall --remote --file=schema.sql
npx wrangler secret put COINGECKO_API_KEY  # and the other secrets in .env.example
npx wrangler deploy
npm test
```

**App**

```bash
cd app
npm install
echo "EXPO_PUBLIC_API_URL=https://your-worker.workers.dev" > .env   # optional; defaults to the hosted backend
npx expo prebuild -p android
cd android && ./gradlew assembleRelease   # APK in app/build/outputs/apk/release/
```

For development, `npm run android` builds a dev client and starts Metro. `npm test` runs the unit tests and `npm run e2e` runs the wallet tests on an emulator with fakewallet (see [app/e2e/README.md](app/e2e/README.md)).

## Roadmap

- Sponsor-funded prizes for the weekly board.
- Instant news calls from CoinGecko webhooks.
- Push-style duel updates, friend lobbies and best-of-three duels.
- Clan battles on market events, private friend groups, duo streaks and a home-screen widget.

---

On-chain data provided by GeckoTerminal · Powered by [CoinGecko API](https://www.coingecko.com/en/api).

## Credits

- Fighters: mascots of Solana community meme coins (BONK, WIF, POPCAT, MEW and others), shown with their logos from CoinGecko. The logos belong to their projects.
- Fallback faces: [Open Peeps](https://www.openpeeps.com/) by Pablo Stanley (CC0), drawn on the phone with [DiceBear](https://www.dicebear.com/) (MIT).
- Fight lettering: [Bangers](https://fonts.google.com/specimen/Bangers) by Vernon Adams (SIL Open Font License).
- The punch-off mini-game was inspired by the boxing duel in Hang MU.
