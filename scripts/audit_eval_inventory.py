"""Diagnose strict eval failures against unchanged source inventory; never changes scoring."""

import json
import sys
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.commerce import blocked, eta  # noqa: E402
from app.planning import local_plan, words  # noqa: E402
from app.schemas import Profile  # noqa: E402


def main():
    report = json.loads((ROOT / "reports/eval-results.json").read_text())
    intents = {c["id"]: c for c in json.loads((ROOT / "data/intents.json").read_text())}
    restaurants = {
        r["id"]: SimpleNamespace(**r) for r in json.loads((ROOT / "data/restaurants.json").read_text())
    }
    dishes = [SimpleNamespace(**d) for d in json.loads((ROOT / "data/dishes.json").read_text())]
    diagnostics = []
    for result in report["results"]:
        if result["success"]:
            continue
        case = intents[result["id"]]
        profile = Profile(**case["profile"]).model_dump()
        plan = local_plan(case["text"])
        if not plan or plan.action != "order":
            continue
        city_matches = []
        safe_matches = []
        for dish in dishes:
            restaurant = restaurants[dish.restaurant_id]
            if restaurant.city != profile["city"] or not restaurant.is_open:
                continue
            if plan.cuisine and plan.cuisine.lower() not in restaurant.cuisine.lower():
                continue
            if plan.query and not set(words(plan.query)) <= set(words(dish.name)):
                continue
            city_matches.append(dish.id)
            if blocked(dish, profile):
                continue
            if plan.max_total and dish.price * (plan.quantity or 1) > plan.max_total:
                continue
            if plan.max_eta and eta(dish, restaurant, profile) > plan.max_eta:
                continue
            safe_matches.append(dish.id)
        diagnostics.append(
            {
                "id": case["id"],
                "request": case["text"],
                "city": profile["city"],
                "open_city_inventory_matches": len(city_matches),
                "safe_matches_within_requested_limits": len(safe_matches),
                "strict_evaluation_success": False,
                "note": "No source inventory changed; strict failure remains in the denominator.",
            }
        )
    output = {"source": "unchanged data/restaurants.json and data/dishes.json", "diagnostics": diagnostics}
    (ROOT / "reports/eval-inventory-audit.json").write_text(json.dumps(output, indent=2))
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()
