"""Real complex-language requests through the selected provider, API and MCP.

No provider keys are read by this script. Secrets remain inside the API process.
"""

import argparse
import asyncio
import json
from datetime import datetime, timezone
from pathlib import Path
import httpx

ROOT = Path(__file__).resolve().parents[1]


SCENARIOS = [
    {
        "id": "delegated_supper",
        "message": "Please arrange a comforting vegetarian supper with total spending capped at eight hundred rupees. Choose for me.",
        "profile": {"diet": "veg", "allergens": ["peanut"]},
        "max_total": 800,
    },
    {
        "id": "jain_mild_gluten_free",
        "message": "Could you rustle up Jain supper for me? Gluten is off the table, spice level must be at most two, and the whole bill must stay below six hundred rupees.",
        "profile": {"diet": "jain", "allergens": ["gluten"]},
        "max_total": 600,
        "spice_max": 2,
    },
    {
        "id": "hinglish_budget",
        "message": "Bhai dinner ke liye koi veg dish choose kar do, poora bill 350 rupaye ke andar. Peanut bilkul nahi.",
        "profile": {"diet": "veg", "allergens": ["peanut"]},
        "max_total": 350,
    },
    {
        "id": "combined_budget_for_two",
        "message": "Could you assemble dinner for a pair of vegetarian colleagues with a combined ceiling of seven hundred rupees? Please pick the dish for us.",
        "profile": {"diet": "veg", "allergens": []},
        "max_total": 700,
        "quantity": 2,
    },
]


def parse_events(body):
    output = []
    for block in body.split("\n\n"):
        event = None
        for line in block.splitlines():
            if line.startswith("event: "):
                event = line[7:]
            elif line.startswith("data: "):
                output.append((event, json.loads(line[6:])))
    return output


async def check(client, provider, scenario):
    profile = {"city": "Bengaluru", "budget": 1000, **scenario["profile"]}
    response = await client.post(
        "/api/eval/token",
        json=profile,
    )
    response.raise_for_status()
    headers = {"Authorization": "Bearer " + response.json()["token"]}
    response = await client.post(
        "/api/chat",
        headers=headers,
        json={
            "provider": provider["id"],
            "allow_fallback": False,
            "message": scenario["message"],
        },
    )
    response.raise_for_status()
    events = parse_events(response.text)
    done = next((data for name, data in events if name == "done"), {})
    errors = [data for name, data in events if name == "error"]
    previews = [data for name, data in events if name == "preview"]
    orders_response = await client.get("/api/orders", headers=headers)
    orders_response.raise_for_status()
    cart = previews[-1]["cart"] if previews else None
    checks = {
        "real_provider_request": done.get("route") == "llm"
        and done.get("llm_requests") == 1
        and done.get("provider") == provider["id"],
        "mcp_cart_preview": bool(cart and cart["items"]),
        "explicit_budget": bool(cart and cart["total"] <= scenario["max_total"]),
        "diet": bool(cart and all(i["veg_type"] == "veg" for i in cart["items"])),
        "allergen": bool(
            cart and all(not set(profile["allergens"]) & set(i["allergens"]) for i in cart["items"])
        ),
        "waited_for_approval": not orders_response.json()["orders"],
    }
    if profile["diet"] == "jain":
        checks["jain"] = bool(cart and all(i["jain_friendly"] for i in cart["items"]))
    if scenario.get("spice_max"):
        checks["spice"] = bool(cart and all(i["spice_level"] <= scenario["spice_max"] for i in cart["items"]))
    if scenario.get("quantity"):
        checks["quantity"] = bool(cart and sum(i["quantity"] for i in cart["items"]) == scenario["quantity"])
    followups = []
    if not errors and all(checks.values()):
        conversation_id = next(data["conversation_id"] for name, data in events if name == "conversation")
        for _ in range(2):
            approved = await client.post(
                "/api/chat",
                headers=headers,
                json={
                    "message": "yes",
                    "provider": provider["id"],
                    "allow_fallback": False,
                    "conversation_id": conversation_id,
                },
            )
            approved.raise_for_status()
            approval_events = parse_events(approved.text)
            followups.extend(approval_events)
            if not any(name == "approval_required" for name, _ in approval_events):
                break
        placed_response = await client.get("/api/orders", headers=headers)
        placed_response.raise_for_status()
        placed = placed_response.json()["orders"]
        checks["placed_after_approval"] = len(placed) == 1
        checks["approval_without_provider_call"] = all(
            data.get("llm_requests") == 0 for name, data in followups if name == "done"
        )
        if placed:
            cancelled = await client.post("/api/orders/" + placed[0]["order_id"] + "/cancel", headers=headers)
            cancelled.raise_for_status()
            checks["cancelled_test_order"] = cancelled.json()["status"] == "CANCELLED"
        errors.extend(data for name, data in followups if name == "error")
    return {
        "provider": provider["id"],
        "model": provider["model"],
        "scenario": scenario["id"],
        "request": scenario["message"],
        "success": not errors and all(checks.values()),
        "checks": checks,
        "errors": errors,
        "usage": done,
        "assistant": "".join(data["delta"] for name, data in events if name == "text"),
        "tools": [data["name"] for name, data in events + followups if name == "tool_start"],
        "followup_usage": [data for name, data in followups if name == "done"],
    }


async def main(args):
    async with httpx.AsyncClient(base_url=args.base_url, timeout=90) as client:
        options = (await client.get("/api/providers")).json()["providers"]
        chosen = [p for p in options if not args.provider or p["id"] in args.provider]
        scenarios = SCENARIOS if args.suite else SCENARIOS[:1]
        jobs = [(provider, scenario) for provider in chosen for scenario in scenarios]
        results = await asyncio.gather(
            *(check(client, provider, scenario) for provider, scenario in jobs), return_exceptions=True
        )
        rows = []
        for (provider, scenario), result in zip(jobs, results):
            if isinstance(result, BaseException):
                result = {
                    "provider": provider["id"],
                    "allow_fallback": False,
                    "model": provider["model"],
                    "success": False,
                    "scenario": scenario["id"],
                    "errors": [{"code": "VERIFICATION_FAILED", "message": type(result).__name__}],
                }
            rows.append(result)
    report = {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "base_url": args.base_url,
        "any_provider_working": any(
            all(r["success"] for r in rows if r["provider"] == p["id"]) for p in chosen
        ),
        "total_scenarios": len(rows),
        "successful_scenarios": sum(r["success"] for r in rows),
        "results": rows,
    }
    target = Path(args.output)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(report, indent=2, ensure_ascii=False))
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0 if rows and all(r["success"] for r in rows) else 2


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://localhost:8000")
    parser.add_argument("--provider", action="append", choices=("groq", "gemini", "openai"))
    parser.add_argument(
        "--suite",
        action="store_true",
        help="Run four independent complex-language scenarios per selected provider",
    )
    parser.add_argument("--output", default=str(ROOT / "reports/provider-verification.json"))
    raise SystemExit(asyncio.run(main(parser.parse_args())))
