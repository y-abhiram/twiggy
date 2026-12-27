"use client";
import { useEffect, useState } from "react";
import { Clock, CloudSun, ArrowRight, Plus } from "lucide-react";
import type { Shop } from "../lib/use-shop";
import type { ContextSuggestions } from "../lib/types";
import { catalogueParams, money, request } from "../lib/api";
import { localStore } from "../lib/storage";
import { FoodImage, DietMark } from "./ui";

export function ContextPicks({ shop }: { shop: Shop }) {
  const [data, setData] = useState<ContextSuggestions | null>(null);
  const [weather, setWeather] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setWeather(localStore.getItem("twiggy_weather") === "true");
  }, []);
  const { city, diet, budget, lat, lng } = shop.profile;
  const allergens = shop.profile.allergens.join(",");
  useEffect(() => {
    if (!shop.ready) return;
    const controller = new AbortController();
    const params = catalogueParams({
      city,
      diet,
      allergens: allergens ? allergens.split(",") : [],
      budget,
      lat,
      lng,
      address: "",
    });
    params.set("budget", String(budget));
    params.set("weather", String(weather));
    setLoading(true);
    request<ContextSuggestions>("/api/suggestions?" + params, "", {
      signal: controller.signal,
    })
      .then((next) => {
        if (!controller.signal.aborted) setData(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setData(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [shop.ready, city, diet, allergens, budget, lat, lng, weather]);
  if (!data?.items.length) return null;
  return (
    <section className="context-section" aria-label="Suggestions for right now">
      <div className="section-heading">
        <div>
          <span className="overline">
            <Clock size={12} /> RIGHT ON TIME
          </span>
          <h2>{data.headline}</h2>
          <p>
            Safe picks for {data.period} in {data.city} · India time
          </p>
        </div>
        <button
          className={`weather-toggle ${weather ? "selected" : ""}`}
          aria-pressed={weather}
          disabled={loading}
          onClick={() => {
            setWeather(!weather);
            localStore.setItem("twiggy_weather", String(!weather));
          }}
        >
          <CloudSun size={16} />
          {weather ? "Weather on" : "Use city weather"}
        </button>
      </div>
      {weather && (
        <p className="weather-context" role="status">
          {loading ? (
            "Checking city weather…"
          ) : data.weather ? (
            <>
              {Math.round(data.weather.temperature_c)}°C · {data.weather.label}{" "}
              in {data.weather.city}.{" "}
              <a
                href={data.weather.source_url}
                target="_blank"
                rel="noreferrer"
              >
                Weather by Open-Meteo
              </a>
            </>
          ) : (
            "Weather is unavailable right now. These picks use the time of day."
          )}
        </p>
      )}
      <div className="context-grid">
        {data.items.map((dish) => (
          <article className="context-card" key={dish.id}>
            <button
              className="context-photo"
              aria-label={`View ${dish.name}`}
              onClick={() => shop.openPick(dish)}
            >
              <FoodImage name={dish.name} cuisine={dish.cuisine} />
            </button>
            <div>
              <span>
                <DietMark type={dish.veg_type} />
                <strong>{dish.name}</strong>
              </span>
              <small>{dish.reason}</small>
              <button
                className="context-restaurant"
                onClick={() => shop.openPick(dish)}
              >
                {dish.restaurant_name} <ArrowRight size={11} />
              </button>
              <footer>
                <strong>{money(dish.price)}</strong>
                <button
                  className="add-btn"
                  aria-label={`Add suggested ${dish.name}`}
                  disabled={shop.cartBusy || shop.chatBusy}
                  onClick={() => shop.editCart(dish.id)}
                >
                  Add <Plus size={13} />
                </button>
              </footer>
            </div>
          </article>
        ))}
      </div>
      {weather && (
        <small className="weather-privacy">
          Uses city-centre weather, never your delivery address or precise GPS.
        </small>
      )}
    </section>
  );
}
