import json
from sqlalchemy import select, func
from .db import SessionLocal
from .models import Restaurant, Dish
from .config import ROOT


def seed():
    with SessionLocal.begin() as db:
        if not db.scalar(select(func.count()).select_from(Restaurant)):
            for item in json.loads((ROOT / "data/restaurants.json").read_text()):
                db.add(Restaurant(**item))
            db.flush()
            for item in json.loads((ROOT / "data/dishes.json").read_text()):
                item["price_paise"] = round(item.pop("price") * 100)
                db.add(Dish(**item))


if __name__ == "__main__":
    seed()
    print("Dataset seeded; original restaurant/dish IDs preserved.")
