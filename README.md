# BeCall

One market call a day. Find out if you are actually good at it.

BeCall is an Android app for the Solana Seeker. Each day it picks one trending Solana token using Coingecko on-chain data. You hold **▲ Up** or **▼ Down** to set your confidence, and your wallet signs the call as a memo on Solana devnet. When the time is up, the call settles against the real price: you gain or lose EXP, build a streak, and see how you did against the crowd.

- **Daily call (24h):** signed by your wallet, so the record is yours and can be checked on-chain.
- **Lightning call (5 min):** no wallet step; BeCall anchors the record on devnet for you.
- **Warm-up:** five instant rounds on real past prices, so the whole loop makes sense in your first minute.
- **Opponents:** you are matched with a player on the other side, or with Gecko Bot (always labelled as a bot).
- **Seeker:** sign in with Seeker Connect; holders of the Seeker Genesis Token get a Verified badge and their own leaderboard.

On-chain data provided by GeckoTerminal · Powered by [Coingecko API](https://www.coingecko.com/en/api).

## Repository

| Folder | What it is |
|---|---|
| `app/` | Expo / React Native Android app |
| `backend/` | Cloudflare Worker (Hono) with D1: sign-in with Solana, Coingecko proxy, calls, settlement cron |
| `docs/screens/` | Screenshots |

Setup, the demo video and the full write-up are coming before submission.
