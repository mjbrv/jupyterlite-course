# Gee service

The server behind **Ask Gee**, koolGee's AI helper. It holds your AI keys, so learners never
see them, and it is where you decide how much each learner may use.

- **Accounts**: learners sign up and sign in from the Ask Gee panel in koolGee.
- **Three AI providers**: Anthropic (Claude), OpenAI and Google Gemini, each with your key.
- **Cost tracking**: every call is priced from its token counts and written to a ledger.
- **Allowances**: each plan has a weekly and a monthly limit in US dollars of AI cost. A learner
  who reaches one is refused until it resets. One learner can be given their own limits.
- **Plans**: `free`, `plus`, `pro` (or your own), each with its limits and its list of models.

```
koolGee (learner's computer)  ──►  Gee service (your server)  ──►  Anthropic / OpenAI / Gemini
   chat panel, notebook tools        accounts, limits, ledger         your API keys
```

The tools Gee uses (read a cell, propose an edit, run a cell) run inside koolGee on the
learner's computer. This service only passes the conversation to the AI and counts the cost.

## Try it on your own computer (no AI key needed)

A stand-in "mock" AI answers from simple rules, which is enough to see every part of Ask Gee.

```powershell
cd service
python -m venv .venv
.venv\Scripts\pip install -e ".[test]"
$env:GEE_CONFIG = "gee.config.dev.toml"
.venv\Scripts\python -m uvicorn koolgee_service.app:app --port 8787
```

Then start koolGee pointed at it, in another terminal:

```powershell
$env:KOOLGEE_GEE_URL = "http://127.0.0.1:8787"
koolgee
```

Open **Ask Gee** (top bar), create an account, and try *fix this cell*, *add a cell*,
*what files are here* or *new notebook*.

## Set it up for real

1. Copy `gee.config.example.toml` to `gee.config.toml` and edit the plans, limits and models.
   **Check every price** against the provider's price page: the prices decide what a call
   costs a learner. The OpenAI and Gemini model names and prices in the example are unconfirmed.
2. Put your keys in the environment (see `.env.example`); never in the config file:
   `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`. A provider with no key is left out
   of what learners can pick, so you can start with one.
3. Run it behind HTTPS:
   ```
   uvicorn koolgee_service.app:app --host 0.0.0.0 --port 8787 --no-proxy-headers
   ```
   or build the `Dockerfile`. Keep it to **one process** (the "replies at once" and sign-in
   throttles are counted in memory). Behind a reverse proxy, set `service.proxies_in_front`
   (usually `1`) so the service sees each caller's own address; leave it at `0` when the
   service is reached directly, or callers could make up their address.
4. Tell koolGee where it is: set `DEFAULT_SERVICE_URL` in `distribution/koolgee/gee.py` before
   a release (or `KOOLGEE_GEE_URL` on one computer).

The database is one SQLite file (`gee.db`) by default; put it on a disk that is kept. For
Postgres, install the `postgres` extra and set `DATABASE_URL`.

## Settings you control

All in `gee.config.toml`; restart the service after a change.

| Setting | What it does |
|---|---|
| `plans.<name>.weekly_usd`, `monthly_usd` | The AI cost one user on that plan may run up per week (Monday to Sunday, UTC) and per calendar month |
| `plans.<name>.models` | The models that plan may use |
| `models.<name>.input_usd`, `output_usd`, `cache_read_usd` | Prices per million tokens, used to cost each call |
| `models.<name>.long_prompt_tokens`, `long_input_usd`, `long_output_usd` | For a model that costs more for long prompts: the size above which the higher prices apply |
| `service.default_plan` | The plan a new account starts on |
| `service.global_monthly_budget_usd` | A ceiling for all users together; Ask Gee pauses for everyone past it |
| `service.open_signup`, `signup_code` | Close sign-up, or ask for a code you share with your learners |
| `service.signups_per_ip_per_day` | Slows down one person making many free accounts |
| `service.proxies_in_front` | How many reverse proxies sit in front of the service (0 when reached directly) |
| `service.max_output_tokens`, `max_request_chars` | The most one reply and one request may be |
| `service.upgrade_url` | Where "Get more" in the app leads |

## Looking after accounts

```
python -m koolgee_service.admin users                      every account, this week's and month's cost
python -m koolgee_service.admin usage --days 30            cost per model, and the top users
python -m koolgee_service.admin calls ada@example.com      one user's recent calls with their cost
python -m koolgee_service.admin set-plan ada@example.com plus
python -m koolgee_service.admin set-limits ada@example.com --weekly 2 --monthly 6
python -m koolgee_service.admin set-limits ada@example.com --clear
python -m koolgee_service.admin block ada@example.com      (and: unblock)
python -m koolgee_service.admin set-password ada@example.com
python -m koolgee_service.admin add-user ada@example.com --plan plus
```

Moving someone to a paid plan is `set-plan` today. Taking payment (for example Stripe
Checkout calling `set-plan` when a payment succeeds) is not built yet.

## Not built yet

- Email verification and "forgot my password" by email (use `admin set-password`).
- Online payment for plans.
- A web page for the admin commands.

## How a call is costed

`cost = input × input_usd + output × output_usd + cache reads × cache_read_usd + cache writes × cache_write_usd`,
per million tokens, rounded up to a millionth of a dollar, using the token counts the provider
reports. A reply the learner stops part-way, or that fails part-way, is charged for what was
used up to then: the provider's count where it has given one, else an estimate from the size
of the request and of what was written (about four characters to a token).
When Claude declines a request and Anthropic's fallback passes it to another model, the call
is still priced at the rates of the model that was asked for.

## Tests

```
python -m pytest
```

They use the mock AI and an in-memory database; no key and no network.

## Notes on the providers

- **Claude** goes through Anthropic's SDK with streaming, adaptive thinking, prompt caching and
  (on models marked `refusal_fallback`) server-side refusal fallback. Claude Opus 5.6 needs
  30-day data retention on your Anthropic organization.
- **OpenAI** and **Gemini** both go through the chat-completions API (Gemini at its
  OpenAI-compatible address). Fields Gemini adds to tool calls are kept and sent back.
- The real providers have not been called yet: that needs your keys. The message conversion
  and stream handling for each are covered by the tests.
