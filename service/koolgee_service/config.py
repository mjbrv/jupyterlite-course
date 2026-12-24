"""Settings: plans, allowances, models and prices come from one TOML file.

The file is named by `GEE_CONFIG` (default `gee.config.toml` in the working folder).
API keys are never in the file: each provider names the environment variable that
holds its key.
"""
from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass, field
from pathlib import Path


class ConfigError(ValueError):
    pass


@dataclass(frozen=True)
class Plan:
    key: str
    label: str
    weekly_usd: float
    monthly_usd: float
    models: tuple[str, ...]


@dataclass(frozen=True)
class ProviderCfg:
    key: str
    kind: str  # "anthropic" | "openai" | "mock"
    key_env: str = ""
    base_url: str = ""
    # OpenAI wants `max_completion_tokens`; some compatible endpoints still want `max_tokens`.
    max_tokens_param: str = "max_completion_tokens"

    @property
    def api_key(self) -> str:
        return os.environ.get(self.key_env, "") if self.key_env else ""

    @property
    def ready(self) -> bool:
        return self.kind == "mock" or bool(self.api_key)


@dataclass(frozen=True)
class ModelCfg:
    key: str
    label: str
    provider: str
    id: str
    # US dollars per million tokens.
    input_usd: float
    output_usd: float
    cache_read_usd: float
    cache_write_usd: float
    # Some models cost more once the prompt (all input tokens) passes a size: above
    # `long_prompt_tokens` the whole call is priced at the `long_` rates. 0 = one price.
    long_prompt_tokens: int = 0
    long_input_usd: float = 0.0
    long_output_usd: float = 0.0
    # Anthropic only: how hard the model thinks ("low" … "max"); empty leaves the default.
    effort: str = ""
    # Anthropic only: let the API hand a declined request to another model.
    refusal_fallback: bool = False

    def cost_micros(self, input: int, output: int, cache_read: int = 0, cache_write: int = 0) -> int:
        """The price of one call in millionths of a dollar, rounded up."""
        input_usd, output_usd, cached = self.input_usd, self.output_usd, 1.0
        if 0 < self.long_prompt_tokens < input + cache_read + cache_write:
            # Cache prices go up in step with the input price.
            cached = self.long_input_usd / self.input_usd if self.input_usd else 1.0
            input_usd, output_usd = self.long_input_usd, self.long_output_usd
        # Tokens times dollars-per-million-tokens is already millionths of a dollar.
        exact = (
            input * input_usd
            + output * output_usd
            + cache_read * self.cache_read_usd * cached
            + cache_write * self.cache_write_usd * cached
        )
        whole = int(exact)
        return whole + (1 if exact > whole else 0)


@dataclass(frozen=True)
class Settings:
    open_signup: bool = True
    signup_code: str = ""
    signups_per_ip_per_day: int = 5
    # Reverse proxies between the internet and this service (0 when it is reached directly).
    # Only then is X-Forwarded-For read, counting that many addresses from its right end.
    proxies_in_front: int = 0
    upgrade_url: str = ""
    session_days: int = 60
    default_plan: str = "free"
    default_model: str = ""
    max_output_tokens: int = 8000
    max_request_chars: int = 400_000
    max_concurrent_per_user: int = 2
    # Every user together; 0 turns the check off.
    global_monthly_budget_usd: float = 0.0
    database_url: str = "sqlite:///gee.db"
    plans: dict[str, Plan] = field(default_factory=dict)
    providers: dict[str, ProviderCfg] = field(default_factory=dict)
    models: dict[str, ModelCfg] = field(default_factory=dict)

    def plan(self, key: str) -> Plan:
        return self.plans.get(key) or self.plans[self.default_plan]

    def models_for(self, plan: Plan) -> list[ModelCfg]:
        """The plan's models whose provider has a key, in the plan's order."""
        out = []
        for key in plan.models:
            model = self.models.get(key)
            if model and self.providers[model.provider].ready:
                out.append(model)
        return out


def _number(table: dict, name: str, where: str, default: float | None = None) -> float:
    value = table.get(name, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
        raise ConfigError(f"{where}: `{name}` must be a number, zero or more")
    return float(value)


def parse(data: dict) -> Settings:
    service = data.get("service", {})

    providers: dict[str, ProviderCfg] = {}
    for key, raw in data.get("providers", {}).items():
        kind = raw.get("kind", key)
        if kind not in ("anthropic", "openai", "mock"):
            raise ConfigError(f"providers.{key}: `kind` must be anthropic, openai or mock")
        providers[key] = ProviderCfg(
            key=key,
            kind=kind,
            key_env=raw.get("key_env", ""),
            base_url=raw.get("base_url", "").rstrip("/"),
            max_tokens_param=raw.get("max_tokens_param", "max_completion_tokens"),
        )

    models: dict[str, ModelCfg] = {}
    for key, raw in data.get("models", {}).items():
        where = f"models.{key}"
        provider = raw.get("provider", "")
        if provider not in providers:
            raise ConfigError(f"{where}: unknown provider `{provider}`")
        if not raw.get("id"):
            raise ConfigError(f"{where}: `id` (the provider's model name) is missing")
        input_usd = _number(raw, "input_usd", where)
        output_usd = _number(raw, "output_usd", where)
        models[key] = ModelCfg(
            key=key,
            label=raw.get("label", key),
            provider=provider,
            id=raw["id"],
            input_usd=input_usd,
            output_usd=output_usd,
            # Usual rates when the file gives none: reads a tenth, writes a quarter more.
            cache_read_usd=_number(raw, "cache_read_usd", where, input_usd * 0.1),
            cache_write_usd=_number(raw, "cache_write_usd", where, input_usd * 1.25),
            long_prompt_tokens=int(_number(raw, "long_prompt_tokens", where, 0)),
            long_input_usd=_number(raw, "long_input_usd", where, input_usd),
            long_output_usd=_number(raw, "long_output_usd", where, output_usd),
            effort=raw.get("effort", ""),
            refusal_fallback=bool(raw.get("refusal_fallback", False)),
        )

    plans: dict[str, Plan] = {}
    for key, raw in data.get("plans", {}).items():
        where = f"plans.{key}"
        names = tuple(raw.get("models", ()))
        for name in names:
            if name not in models:
                raise ConfigError(f"{where}: unknown model `{name}`")
        plans[key] = Plan(
            key=key,
            label=raw.get("label", key.title()),
            weekly_usd=_number(raw, "weekly_usd", where),
            monthly_usd=_number(raw, "monthly_usd", where),
            models=names,
        )
    if not plans:
        raise ConfigError("the config needs at least one [plans.<name>] section")

    default_plan = service.get("default_plan", "free")
    if default_plan not in plans:
        raise ConfigError(f"service.default_plan: there is no plan named `{default_plan}`")

    return Settings(
        open_signup=bool(service.get("open_signup", True)),
        signup_code=str(service.get("signup_code", "")),
        signups_per_ip_per_day=int(service.get("signups_per_ip_per_day", 5)),
        proxies_in_front=int(_number(service, "proxies_in_front", "service", 0)),
        upgrade_url=str(service.get("upgrade_url", "")),
        session_days=int(service.get("session_days", 60)),
        default_plan=default_plan,
        default_model=str(service.get("default_model", "")),
        max_output_tokens=int(service.get("max_output_tokens", 8000)),
        max_request_chars=int(service.get("max_request_chars", 400_000)),
        max_concurrent_per_user=int(service.get("max_concurrent_per_user", 2)),
        global_monthly_budget_usd=_number(service, "global_monthly_budget_usd", "service", 0.0),
        database_url=os.environ.get("DATABASE_URL") or str(service.get("database_url", "sqlite:///gee.db")),
        plans=plans,
        providers=providers,
        models=models,
    )


def load(path: str | os.PathLike | None = None) -> Settings:
    file = Path(path or os.environ.get("GEE_CONFIG") or "gee.config.toml")
    if not file.is_file():
        raise ConfigError(
            f"No config file at {file.resolve()}. Copy gee.config.example.toml to "
            "gee.config.toml, or point GEE_CONFIG at your file."
        )
    with file.open("rb") as handle:
        return parse(tomllib.load(handle))
