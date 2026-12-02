# VeilSignal — DoraHacks submission draft (Terminal 3 Build+Scale Agent Micro Grant)

SUBMITTED 2026-12-02 ~10:57 WIB — status Under Review, track "T3N integrated
agent with the most traction", tag Crypto/Web3 (single-select picker: AI not
applied). Video: https://www.youtube.com/watch?v=cq-l5O-Xm0k. This file is
kept as the record of what was submitted.

Prepared 2026-12-02. Fill the video URL once the demo video is uploaded; verify
every field against the live DoraHacks form before submitting.

## Create Build form values
- Name: VeilSignal
- Brief description: Confidential strategy execution on Terminal 3 — subscribers get the signal, never the secret.
- Tags: AI, Crypto/Web3
- Website URL: https://veilsignal.vercel.app
- GitHub Repo: https://github.com/ZyeL13/veilsignal
- Video: https://www.youtube.com/watch?v=cq-l5O-Xm0k (uploaded 2026-12-02 10:48 WIB to @0xzyel, Public, title "VeilSignal — Confidential Strategy Execution on Terminal 3")
- Telegram (primary contact): @Zyel13
- Backup contact: Discord — .zyel
- Looking for teammates: No

## Submission questions (all required)
(a) List all DIDs created for your solution in this period:
```
Creator DID: did:t3n:da8e2c09f12f528feddf677d92d499b8c9a1d0a4
Subscriber org DID: did:t3n:3b8805eed7c310fa1c7b2ef097b0ca31e6e5d167
Subscriber agent DID: did:t3n:3b10c3ff2fcbabd2a9c4a332d9a955fe581186ec
TEE contract: z:da8e2c09f12f528feddf677d92d499b8c9a1d0a4:veil-strategy (id 1221)
```
(b) One-liner: VeilSignal lets strategy creators sell the signal without ever
revealing the strategy — parameters stay sealed in a Terminal 3 enclave and
subscribers only ever receive BUY/SELL/HOLD.
(c) Why agentic governance / how using T3: The whole product is delegation
under policy. The creator's agent runs a TEE contract in the creator tenant;
strategy parameters live in a contract-only private map written through a
self-only `store-config` function. Subscriber agents invoke only the
delegated `evaluate-strategy` function via `updateMemberDelegation` /
`fanOutGrant` — the platform itself rejects any other function
(`function_not_delegated`) and any ungranted invoke
(`member_delegation_not_found`), and revocation is enforced on-chain. No
central server ever sees the parameters.
(d) Why it exists / problem (2-3 sentences): Profitable trading strategies
leak the moment they are shared — copy-trading exposes the parameters that
make a strategy work, so creators either stay private or lose their edge.
VeilSignal lets creators monetize a strategy while the parameters never leave
their own enclave, so subscribers get a trustworthy signal and creators keep
their secret.
(e) Biggest gaps: Real user adoption is the gap — the tech is verified on
testnet but the hosted demo is a local simulator, so turning demo visitors
into real T3N subscribers (with their own DIDs, delegations, and credit
consumption) is the work ahead; plus making the delegation UX simple enough
for non-technical strategy creators.

## Links
- Repo: https://github.com/ZyeL13/veilsignal
- Live demo: https://veilsignal.vercel.app
- Demo video: TBD (upload demo/veilsignal-demo.mp4 to YouTube first)
- Proof doc: https://github.com/ZyeL13/veilsignal/blob/main/docs/PROOF.md
- Contact (Telegram): @Zyel13

## Project name
VeilSignal

## Tagline (pick one, form permitting)
Confidential strategy execution on Terminal 3 — subscribers get the signal, never the secret.

## Short description
VeilSignal is a confidential strategy execution network on Terminal 3. A
strategy creator seals their proprietary parameters inside their own T3N
tenant; subscribers delegate only the right to run one function
(`evaluate-strategy`) and receive the signal — never the secret. The strategy
runs in a TEE contract, policy and state live in contract-only private maps,
and every grant, execution, and revocation is enforced on-chain.

## Long description (adapt to the form's limits)
The problem: profitable trading strategies leak the moment they are shared.
Copy-trading and signal groups expose the parameters that make a strategy
work, so creators either keep strategies private or watch their edge get
arbitraged away.

VeilSignal solves it with Terminal 3 confidential compute. The creator's
strategy parameters are stored through a self-only contract function
(`store-config`) into a private map readable only by the contract itself.
Subscribers grant themselves nothing — the creator delegates exactly one
function, `evaluate-strategy`, to a subscriber's agent via
`updateMemberDelegation` / `fanOutGrant`. The subscriber's agent invokes the
creator's contract from its own tenant and gets back only the signal (BUY /
SELL / HOLD, confidence bucket, risk class). Delegating `store-config` is
rejected by the platform (`function_not_delegated`), so parameters can never
be read or overwritten by a subscriber.

Verified live on T3N testnet (2026-11-30, full cycle, see docs/PROOF.md):
- TEE contract `z:da8e2c09f12f528feddf677d92d499b8c9a1d0a4:veil-strategy`, id 1221, v0.1.0
- Ungranted invoke → HTTP 403 `member_delegation_not_found`
- Granted invoke → BTC/USD BUY, medium confidence, execution_id `7f5e25ffe72bcd46`, no config fields in the result
- Delegated `store-config` → HTTP 403 `function_not_delegated`
- Revoke → grants `[]`; post-revoke invoke → HTTP 403 `member_delegation_not_found`

The demo strategy is an EMA crossover with an ATR volatility guard
(Veil MA Crossover v0.1.0, BTC/ETH/SOL). The hosted demo at
veilsignal.vercel.app is the local simulator, clearly labelled as such —
paper trading only, no live orders, no deposits, no real funds. The live
T3N proof is in the repo.

Built with: Rust (WASM component, 14/14 cargo tests), TypeScript SDK
(@terminal3/t3n-sdk 5.44.1), Vite + React frontend, Vercel hosting.

## Traction / visibility notes (judging is 80% traction, 20% visibility)
- Live demo + public repo since 2026-11-30; demo video on YouTube.
- Tag @terminal3io on launch posts; join the Terminal 3 Developer TG group
  (@terminal3developer) for questions/credits.
- Traction proof the judges want: T3 credits consumed across unique DIDs
  + a user dashboard / analytics — the demo's audit log is the starting
  point; real subscriber usage is the post-submission push.
