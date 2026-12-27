"""PostgreSQL runtime checks: concurrent checkout and real worker-driven SSE."""

import concurrent.futures
import json
import os
import httpx

BASE = os.environ.get("TWIGGY_API_URL", "http://localhost:8000")


def main():
    with httpx.Client(base_url=BASE) as client:
        r = client.post(
            "/api/eval/token", json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 100000}
        )
        r.raise_for_status()
        headers = {"Authorization": "Bearer " + r.json()["token"]}
        restaurant = client.get("/api/restaurants", headers=headers).json()["restaurants"][0]
        dish = client.get("/api/restaurants/" + restaurant["id"] + "/menu", headers=headers).json()["dishes"][
            0
        ]
        client.post(
            "/api/cart/items", headers=headers, json={"dish_id": dish["id"], "quantity": 1}
        ).raise_for_status()
        preview = client.post("/api/orders/preview", headers=headers).json()

    def place(_):
        with httpx.Client(base_url=BASE) as client:
            r = client.post(
                "/api/orders", headers=headers, json={"confirmation_id": preview["confirmation_id"]}
            )
            r.raise_for_status()
            return r.json()["order_id"]

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
        ids = list(executor.map(place, range(8)))
    assert len(set(ids)) == 1
    print("PASS: 8 concurrent PostgreSQL checkout requests produced exactly 1 order.", flush=True)
    with httpx.Client(base_url=BASE, timeout=30) as client:
        states = []
        with client.stream("GET", f"/api/orders/{ids[0]}/events", headers=headers) as response:
            response.raise_for_status()
            for line in response.iter_lines():
                if line.startswith("data: "):
                    state = json.loads(line[6:])["status"]
                    states.append(state)
                    if state != "PLACED":
                        break
        assert states and states[-1] in ("ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"), states
        print(f"PASS: authenticated SSE received worker-driven status: {states[-1]}.")
        if states[-1] == "ACCEPTED":
            client.post(f"/api/orders/{ids[0]}/cancel", headers=headers).raise_for_status()


if __name__ == "__main__":
    main()
