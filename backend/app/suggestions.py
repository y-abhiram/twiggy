"""Safe context ranking using real menu metadata, IST time and opt-in city weather."""

import math
import re
import time
from datetime import datetime, timedelta, timezone
import httpx
from sqlalchemy import select
from .config import settings
from .db import SessionLocal
from .models import Dish, Restaurant
from .schemas import CITIES
from . import commerce as c

IST = timezone(timedelta(hours=5, minutes=30))
_weather_cache = {}


def meal_period(now=None):
    hour = (now or datetime.now(timezone.utc)).astimezone(IST).hour
    if 5 <= hour < 11:
        return "breakfast"
    if 11 <= hour < 16:
        return "lunch"
    if 16 <= hour < 19:
        return "snack"
    if 19 <= hour < 24:
        return "dinner"
    return "late-night"


def weather_label(code):
    if code == 0:
        return "Clear"
    if code in (1, 2, 3):
        return "Cloudy"
    if code in (45, 48):
        return "Foggy"
    if code in (51, 53, 55, 56, 57):
        return "Drizzle"
    if code in (61, 63, 65, 66, 67, 80, 81, 82):
        return "Rain"
    if code in (71, 73, 75, 77, 85, 86):
        return "Snow"
    if code in (95, 96, 99):
        return "Thunderstorms"
    return "Weather update"


async def city_weather(city):
    cached = _weather_cache.get(city)
    if cached and cached[0] > time.time():
        return cached[1]
    # Weather never receives a user's address, precise GPS, ID or saved profile.
    lat, lng = CITIES[city]
    key = settings().openmeteo_api_key
    endpoint = (
        "https://customer-api.open-meteo.com/v1/forecast" if key else "https://api.open-meteo.com/v1/forecast"
    )
    params = {
        "latitude": lat,
        "longitude": lng,
        "current": "temperature_2m,weather_code",
        "timezone": "Asia/Kolkata",
    }
    if key:
        params["apikey"] = key
    data = None
    try:
        async with httpx.AsyncClient(timeout=4) as client:
            response = await client.get(endpoint, params=params)
            response.raise_for_status()
        current = response.json()["current"]
        temperature = float(current["temperature_2m"])
        code = int(current["weather_code"])
        observed = datetime.fromisoformat(current["time"])
        observed = observed.replace(tzinfo=IST) if observed.tzinfo is None else observed
        if not math.isfinite(temperature) or not -80 <= temperature <= 65 or not 0 <= code <= 99:
            raise ValueError("Weather outside valid range")
        if abs((datetime.now(timezone.utc) - observed).total_seconds()) > 7200:
            raise ValueError("Stale weather")
        data = {
            "temperature_c": temperature,
            "code": code,
            "label": weather_label(code),
            "observed_at": observed.isoformat(),
            "city": city,
            "source": "Open-Meteo",
            "source_url": "https://open-meteo.com/",
        }
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        pass
    _weather_cache[city] = (time.time() + (600 if data else 30), data)
    return data


def rank(db, profile, period, weather=None):
    cues = {
        "breakfast": ("idli", "dosa", "poha", "upma", "sambar"),
        "lunch": ("dal", "rice", "biryani", "roti", "khichdi", "bowl"),
        "snack": ("chaat", "pani puri", "soup", "salad", "chikki", "brownie"),
        "dinner": ("dal", "biryani", "curry", "roti", "noodles", "khichdi"),
        "late-night": ("soup", "idli", "dosa", "khichdi", "dal"),
    }[period]
    rain = bool(
        weather and weather["code"] in (51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99)
    )
    hot = bool(weather and weather["temperature_c"] >= 30)
    cold = bool(weather and weather["temperature_c"] <= 18)
    candidates = []
    for restaurant, dish in db.execute(
        select(Restaurant, Dish)
        .join(Dish)
        .where(Restaurant.city == profile["city"], Restaurant.is_open.is_(True))
    ):
        if c.blocked(dish, profile):
            continue
        name = dish.name.lower()
        time_match = any(word in name for word in cues)
        weather_match = (rain or cold) and any(
            w in name for w in ("soup", "dal", "curry", "sambar", "khichdi")
        )
        weather_match = weather_match or (hot and any(w in name for w in ("salad", "fruit", "idli", "curd")))
        if period in ("lunch", "dinner", "late-night") and restaurant.cuisine == "Desserts":
            continue
        reason = (
            "Comforting picks for " + weather["label"].lower() + " weather"
            if weather_match and (rain or cold)
            else "Fresh picks for a warm day"
            if weather_match
            else "A good fit for " + period
        )
        output = c.dish_out(dish, restaurant, profile).model_dump()
        output.update(restaurant_name=restaurant.name, cuisine=restaurant.cuisine, reason=reason)
        score = (
            int(time_match) * 3 + int(weather_match) * 4,
            dish.price_paise <= profile["budget"] * 100,
            dish.rating,
            restaurant.rating,
            -output["eta_minutes"],
        )
        candidates.append((score, output))
    candidates.sort(key=lambda item: item[0], reverse=True)
    result = []
    seen = set()
    for _, dish in candidates:
        base = re.sub(r"\s+\([^)]*\)$", "", dish["name"]).casefold()
        if base in seen:
            continue
        seen.add(base)
        result.append(dish)
        if len(result) == 4:
            break
    return result


async def recommend(profile, include_weather=False):
    period = meal_period()
    weather = await city_weather(profile["city"]) if include_weather else None
    with SessionLocal() as db:
        items = rank(db, profile, period, weather)
    return {
        "period": period,
        "timezone": "Asia/Kolkata",
        "city": profile["city"],
        "headline": {
            "breakfast": "Start the day deliciously",
            "lunch": "Your lunch break, sorted",
            "snack": "A little afternoon pick-me-up",
            "dinner": "Something good for tonight",
            "late-night": "For those late-night cravings",
        }[period],
        "weather_status": "available" if weather else "unavailable" if include_weather else "off",
        "weather": weather,
        "items": items,
    }
