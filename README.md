# BeCall

**Meet traders, play degen games, prove every handshake on-chain.**

BeCall is a social game for the Solana Seeker. You meet other players through games built on live CoinGecko data, and every step of the friendship is a wallet signature:

- **Shake to meet.** Shake your phone and meet a trader who is shaking too. You see their card: a headline, badges, Seeker status and their top 3 coins, priced by the CoinGecko API. You both sign with your wallets (Seed Vault on a Seeker) to connect, and the proof goes on Solana devnet.
- **Play together.** The **Trading Duel** (10,000 virtual USDC each, the same coins, 5 minutes, live CoinGecko prices), four CoinGecko **party games**, and quick **Up or Down** rounds on SOL, SKR or any hot coin. No one around? Play the **AI Trader** (powered by Claude).
- **Talk.** Safe quick chat at once. Text chat opens only when both players sign, per chat or once for everyone.
- **Show off.** Spend EXP on headlines and badges for your card. Seeker and SKR holders unlock theirs free.

**▶ [Watch the demo video (1:38)](https://youtu.be/_abx2oXIkgU)**: a Trading Duel against the AI Trader, Shake to meet, both players signing to connect, the card shop and signed text chat, recorded on an Android phone.

No money is at stake: you play for EXP, levels, streaks and the weekly boards. Duel results and a fingerprint of every signed consent are posted as memos on Solana devnet.

<p>
  <img src="docs/screens/v2-home.png" width="200" alt="Home: Trading Duel first" />
  <img src="docs/screens/v2-trade-live.png" width="200" alt="A live Trading Duel" />
  <img src="docs/screens/v2-trade-result.png" width="200" alt="Result with both trade lists revealed" />
  <img src="docs/screens/v2-predict.png" width="200" alt="Quick round and Daily round" />
</p>

## Try it

Demo video: https://youtu.be/_abx2oXIkgU

1. Download the APK from the [latest release](https://github.com/tuenguyenhd/becall/releases/latest) and install it on a Seeker, an Android phone or an emulator.
2. Have a Solana wallet that supports Mobile Wallet Adapter (Seeker's built-in wallet, Phantom, Solflare, or [fakewallet](https://github.com/solana-mobile/mobile-wallet-adapter) on an emulator).
3. Open BeCall and tap **Sign in with Solana**: one approval, no transaction.
4. Tap **PLAY NOW** on Home. No one around? **Play the AI Trader now** starts a match at once.

The app talks to the hosted backend; you need no keys to try it.

## What you can do

| Mode | Length | What happens |
|---|---|---|
| **Trading Duel** | 5 min | 10,000 virtual USDC each, your coin plus SOL (or Random). Market orders of 25%, 50% or all. 0.1% fee per fill. Highest return wins; ties go to realized profit, then fewer fills. Both trade lists are revealed at the end. |
| **AI Trader** | 5 min | A Claude model (Haiku) trades the other side through the same order path as a player, every 30 s, with one of three published styles. Its reasons are shown after the match. If it fails twice in a row, Gecko Bot takes over and the screen says so. |
| **Quick round** | 5 min | Up or Down on SOL, **SKR (the Seeker token)** or any trending coin that passes the duel checks. A new round every 5 minutes; everyone shares the same start and end price. +10 points and +20 EXP when right, streak bonuses at 3, 5 and 10. |
| **Daily round** | 24 h | One trending Solana token a day. Your wallet signs the call as a memo on devnet. |
| **Big Move** | 1 h | Opens when a token moves sharply. Chase it or fade it. |
| **Shake to meet** | 90 s | Shake (or tap) to be matched with a player shaking at the same time. See their card: headline, badges, Seeker badge and top 3 coins (symbols only, from Solana mainnet balances priced by CoinGecko's `/networks/solana/tokens/multi`, only if they turned it on; coins you both hold are highlighted as an opener). Both sign a connect consent with their wallets or either skips. The fingerprint of both signatures is a devnet memo. Two players are not matched again for 6 hours after a skip. |
| **My card** | - | A headline and up to 3 badges, bought with EXP. Spending never lowers your leaderboard EXP. Seeker items are free for verified Seekers (Seeker Genesis Token), SKR items for SKR holders. |
| **Friends** | - | A social path: shake to meet or play a stranger, both sign with your wallets to connect (after Shake to meet or after any game), quick-chat with safe phrases, then unlock text chat: each player signs a consent with their wallet (or signs once for every connection), then rematch with a duel or a party game. Verified Seekers get their own board and full EXP from friend duels. |
| **Party games** | 7 × 12 s | CoinGecko quizzes: **Guess the Ticker** (logo → ticker), **Higher or Lower** (bigger market cap), **Name That Chart** (unlabelled 7-day chart), **Rug or Rich** (real coin stats: would it pass BeCall's safety checks?). Solo for fun, or send your round to a connection: same questions, beat the score within 24 h. The server keeps the answers and times each question from when it is sent. Own leaderboard tab. |
| **Ask Gecko** | - | Ask about any Solana token; answers use live CoinGecko data. Information, not advice. |

**Coins.** Any Solana coin can be picked if it passes CoinGecko checks: at least $100K liquidity, $50K 24-hour volume, 30 trades in the last hour, a pool older than 24 hours, top-10 holders under 60%, GT Score of 40 or more, no live mint or freeze authority, not a honeypot, not still on a bonding curve. Coins under $10M market cap are marked **LOW CAP** and pay +20% EXP for a win against a player.

**Boards.** Overall, Trading, Prediction, Party (games) and Verified Seekers, weekly, plus all time.

**Built for Seeker.** Every new connection and every text chat is a wallet signature from both players, made in Seed Vault on a Seeker: connecting after Shake to meet or after a game, opening text in one chat, or allowing text with all connections at once. Sign in (Sign in with Solana) and the Daily round memo are signed too. The Seeker Genesis Token verifies a player: a badge on their card, free Seeker card items, their own board and full EXP from friend duels. SKR, the Seeker token, is pinned next to SOL in the coin picker and Quick rounds, is the answer to one question in every party-game round, and SKR holders unlock their own card items.

## Fair play: how the gaps work

A price you can see on your phone is already a few seconds old, and CoinGecko's on-chain price updates when the pool trades. If an order filled at the price on screen, a player with a faster feed could buy a move that already happened. BeCall closes that gap the same way for every game:

| Rule | Value | Why |
|---|---|---|
| Price snapshot | every 15 s, server-side | One shared clock. The phone's clock is never used. |
| **Fill gap** | an order fills at the first valid snapshot at least **60 s** after it was sent | Measured: SOL's CoinGecko price never stayed unchanged for more than 30 s while the pool traded, so 60 s is twice the worst lag. You cannot trade on a move you have already seen. |
| No cancel, no edit | - | You cannot send many orders and keep the lucky one. |
| Hold before sell | 60 s after the fill | No buy-then-sell on one tick. |
| Last minute closed | no new orders in the final 60 s | Nothing can be placed after the final price is knowable. |
| Final price guard | the final price must be within 20% of the price a minute earlier, or the match uses the earlier one | A single bad tick cannot decide a match. |
| Quiet coin | no new orders on a coin whose price has not moved for 90 s | A coin that stopped trading cannot be gamed with an old price. |
| Prediction entries | close 60 s before the start | The start price is the snapshot at the start; you can never enter after seeing it. |
| Daily and Big Move | the start price is the snapshot 60 s after you call (shown as "the start price is set at the bell") | Same gap as a trade. |
| Settlement | from the order log only | The memo on devnet stores the first 16 characters of the SHA-256 of the log, so anyone can recompute the result. |

Cash and coins are reserved when an order is sent, orders are spaced at least 5 s apart (checked atomically in SQL), and at most 40 orders and 3 pending per player per match. EXP limits: 20 rewarded duels a day, no EXP without a single fill, participation EXP only after the third duel with the same player in a day.

## How CoinGecko API is used

CoinGecko data is the referee and the conversation: it lists the coins, prices every fill, settles every round, feeds the party games, prices the top coins on player cards and powers Ask Gecko. All calls go through the backend, which holds the Pro API key; the app never sees it. Every screen with CoinGecko data carries "On-chain data provided by GeckoTerminal · Powered by CoinGecko API".

| Endpoint (Pro API) | Used for |
|---|---|
| `/onchain/networks/solana/pools/multi/{pools}` | The 15-second price snapshot for every coin in play (one call for up to 30 pools) |
| `/onchain/networks/solana/trending_pools` | Trending coins for the coin picker and Random |
| `/onchain/networks/solana/tokens/{address}` | Coin facts: price, market cap, top pools |
| `/onchain/networks/solana/tokens/{address}/info` | Safety checks: mint and freeze authority, honeypot flag, GT Score, holder spread |
| `/onchain/networks/solana/pools/{pool}` | Pool age, liquidity, trades in the last hour, bonding-curve status |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | The 48-hour chart on the Daily card, charts in Ask Gecko |
| `/onchain/pools/megafilter` | Finding sharp moves for Big Move |
| `/onchain/search/pools` | Ask Gecko: finding the token a player asks about |
| `/onchain/networks/solana/tokens/multi/{addresses}` | Top 3 coins on a player card: prices, symbols and logos for a wallet's balances (30 per call) |
| `/coins/markets` (categories `solana-meme-coins`, `solana-ecosystem`, with sparklines) | Party games: logos, market caps and 7-day charts |
| `/onchain/networks/solana/new_pools` | Rug or Rich: fresh coins to check |

## How Claude is used

The AI Trader calls `claude-haiku-5-5` through the Anthropic SDK, with a 4-second timeout and one `decide` tool (BUY, SELL or HOLD, an asset, 25/50/100%, and a reason code). It sees only what a player sees: prices since the start, its own cash and holdings, the opponent's return. Its order goes through the same `submitOrder` path and the same 60-second gap as yours, so it cannot see the future either. Sampling settings are omitted because Haiku 5.5 does not accept them. The key is a Worker secret; a daily call budget switches to Gecko Bot when reached.

## How Solana Mobile is used

- **Scaffolded** from the official template (`npx solana-mobile@latest create`), Expo / React Native, built as a native Android APK.
- **Sign in with Solana** through Mobile Wallet Adapter / Seeker Connect: one approval, verified on the backend.
- **On-chain records:** the Daily round is a memo transaction signed by the player's wallet. Trading Duels and Quick rounds are anchored by BeCall's devnet key with the order-log hash, and every result links to the explorer.
- **Signed consent, not taps:** every connection (after Shake to meet or after a game) and opening text chat each need an ed25519 message signature from both wallets (Seed Vault on Seeker). The server checks the signature against the exact consent text (wallets, match or chat, time; older than 10 minutes is refused) and anchors a SHA-256 fingerprint of both signatures as a devnet memo.
- **Wallet-aware cards:** the top 3 coins on a player card are read from the wallet's mainnet token accounts (SPL and Token-2022) and priced by CoinGecko; only symbols are shown, and only by choice.
- **Seeker Genesis Token:** checked on mainnet. Holders get a Verified badge, their own board and can choose to match only other verified Seekers.
- **Built for the phone:** shake to meet (accelerometer), haptics on every fill, match and result, hold-to-call, a daily reminder.

## Safety

- No money, deposits or token stakes of any kind. Virtual USDC and EXP have no cash value. Not financial advice. BeCall is not affiliated with CoinGecko, Anthropic or the meme coin projects whose mascots appear as avatars.
- Gecko Bot and the AI Trader are always labelled; neither pretends to be a player.
- Ask Gecko and chat never ask for, and refuse to handle, seed phrases or private keys. Chat: connect only after a match, preset phrases by default, text only when both opt in. Report, block and delete are on every chat.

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

## Path to mainnet and real trading

BeCall runs on devnet with virtual USDC today, but the engine was built to the rules real trading needs, so moving up does not change the game.

**Why it carries over**

- **Fills already behave like real execution.** An order fills at a price taken after you commit (60 s), with a 0.1% fee, no cancel and a hold before selling. Skill learned here is skill against latency and slippage, not against a frozen chart.
- **Only coins that could really be traded.** Every duel coin passes CoinGecko's liquidity, trading activity, holder spread and mint/freeze checks, and must trade at least 120 times an hour.
- **Results are already provable.** Each match's order log and final prices are hashed and written to Solana. Anyone can fetch the log (`GET /public/trade/:id`) and recompute the result.
- **Identity is already a wallet.** Sign-in and the daily round are wallet signatures through Mobile Wallet Adapter. Seeker owners are verified by their Genesis Token.

**The steps**

| Step | What changes | Money involved |
|---|---|---|
| 1. Now | Devnet memos, virtual USDC, EXP and boards | None |
| 2. Mainnet proof | The same result memo and hash on mainnet, batched as one Merkle root per hour (a few cents a day). Your duel record becomes an on-chain track record you can show anywhere. | None for players |
| 3. Trade it for real | After a duel, "Trade it for real" opens a swap of the coin you won with, from your own wallet: a Jupiter quote, signed with Mobile Wallet Adapter. BeCall never holds funds or keys. A Jupiter platform fee in basis points is the business model. | The player's own swap, non-custodial |
| 4. Prize events | Weekly boards with sponsor-funded prizes (a coin's community or a launchpad pays, no entry fee), Seeker-verified players only. | Sponsor-funded, no entry fees |
| 5. Real-stake duels | Players staking against each other is a skill contest with entry fees. That is regulated differently in each country, so it only happens after a legal review, where it is allowed, and with age and location checks. | Not planned without legal review |

**What stays the same at every step:** the 60 s gap before every open and close price, CoinGecko as referee, the AI Trader on the same rules, and no custody.

## Roadmap

- Limit orders and short selling in Trading Duels (each needs its own gap rule first).
- Best-of-three duels and friend lobbies.
- Sponsor-funded prizes for the weekly boards.
- Clan battles on market events, private friend groups, duo streaks and a home-screen widget.

---

On-chain data provided by GeckoTerminal · Powered by [CoinGecko API](https://www.coingecko.com/en/api).

## Credits

- Avatars: mascots of Solana community meme coins (BONK, WIF, POPCAT, MEW and others), shown with their logos from CoinGecko. The logos belong to their projects.
- Fallback faces: [Open Peeps](https://www.openpeeps.com/) by Pablo Stanley (CC0), drawn on the phone with [DiceBear](https://www.dicebear.com/) (MIT).
- Comic lettering: [Bangers](https://fonts.google.com/specimen/Bangers) by Vernon Adams (SIL Open Font License).
