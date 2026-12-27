"use client";
import { useState, useMemo, useCallback } from "react";
import {
  Search,
  Leaf,
  Flame,
  Heart,
  Clock,
  MapPin,
  ShoppingBag,
  ArrowRight,
  Plus,
  ShieldCheck,
} from "lucide-react";
import type { Shop } from "../lib/use-shop";
import { money, label } from "../lib/api";
import { dishDescription } from "../lib/food";
import {
  Dialog,
  CloseButton,
  FoodImage,
  DietMark,
  Quantity,
  Rating,
} from "./ui";
export function RestaurantMenu({
  shop,
  onCart,
  onGroup,
}: {
  shop: Shop;
  onCart: () => void;
  onGroup: () => void;
}) {
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all");
  const close = useCallback(() => shop.setSelected(null), [shop.setSelected]);
  const selected = shop.selected!;
  const dishes = useMemo(
    () =>
      selected.dishes.filter(
        (d) =>
          d.name.toLowerCase().includes(query.toLowerCase()) &&
          (filter !== "veg" || d.veg_type === "veg") &&
          (filter !== "mild" || d.spice_level <= 2) &&
          (filter !== "safe" || d.eligible),
      ),
    [selected, query, filter],
  );
  return (
    <Dialog
      title={`${selected.restaurant.name} menu`}
      onClose={close}
      kind="menu"
      wide
    >
      <div className="menu-cover">
        <FoodImage cuisine={selected.restaurant.cuisine} />
        <div className="menu-cover-shade" />
        <CloseButton onClick={close} label="Close menu" />
        <div className="menu-cover-content">
          <span className="overline">FRESH FROM THE KITCHEN</span>
          <h1>{selected.restaurant.name}</h1>
          <p>
            {selected.restaurant.cuisine} <span>·</span> {shop.profile.city}
          </p>
        </div>
      </div>
      <button className="start-group-btn" onClick={onGroup}>
        Order with friends · Start a shared cart <ArrowRight size={15} />
      </button>
      <div className="menu-summary">
        <span>
          <Rating value={selected.restaurant.rating} /> Restaurant rating
        </span>
        <span>
          <Clock size={16} />
          {selected.restaurant.eta_minutes} mins
        </span>
        <span>
          <MapPin size={16} />
          {selected.restaurant.distance_km} km
        </span>
        <button
          className={`save-menu ${shop.favourites.includes(selected.restaurant.id) ? "saved" : ""}`}
          onClick={() => shop.toggleFavourite(selected.restaurant.id)}
        >
          <Heart
            size={16}
            fill={
              shop.favourites.includes(selected.restaurant.id)
                ? "currentColor"
                : "none"
            }
          />
          {shop.favourites.includes(selected.restaurant.id)
            ? "Saved"
            : "Save for later"}
        </button>
      </div>
      <div className="menu-content">
        <div className="menu-toolbar">
          <h2>What looks good?</h2>
          <div className="menu-search">
            <Search size={17} />
            <input
              aria-label="Search this menu"
              placeholder="Search this menu"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
        <div className="menu-filters">
          {[
            { id: "all", label: "All dishes", icon: null },
            { id: "veg", label: "Vegetarian", icon: Leaf },
            { id: "mild", label: "Mild & comforting", icon: Flame },
            { id: "safe", label: "Fits my preferences", icon: ShieldCheck },
          ].map((f) => (
            <button
              key={f.id}
              className={filter === f.id ? "selected" : ""}
              onClick={() => setFilter(f.id)}
            >
              {f.icon && <f.icon size={14} />} {f.label}
            </button>
          ))}
        </div>
        <p className="menu-note">
          Allergen and dietary details are shown for every dish. Photos are
          serving suggestions.
        </p>
        <div className="menu-grid">
          {dishes.map((d) => {
            const line = shop.cart.items.find((i) => i.dish_id === d.id);
            return (
              <article
                className={`dish-card ${!d.eligible ? "restricted" : ""}`}
                key={d.id}
              >
                <div className="dish-card-copy">
                  <div className="dish-labels">
                    <DietMark type={d.veg_type} />
                    {d.jain_friendly && <span>Jain-friendly</span>}
                    {d.rating >= 4.5 && (
                      <span className="dish-favourite">
                        <Rating value={d.rating} />
                      </span>
                    )}
                  </div>
                  <h3>{d.name}</h3>
                  <strong className="dish-price">{money(d.price)}</strong>
                  <p>{dishDescription(d.name, d.spice_level)}</p>
                  <div className="dish-meta">
                    <span>
                      <Flame size={12} />{" "}
                      {d.spice_level <= 2
                        ? "Mild"
                        : d.spice_level <= 3
                          ? "Medium"
                          : "Spicy"}
                    </span>
                    <span>
                      <Clock size={12} />
                      {d.prep_minutes} min prep
                    </span>
                  </div>
                  <small className={d.eligible ? "" : "blocked-label"}>
                    {!d.eligible
                      ? d.blocked_reason?.split(": ").slice(1).join(": ")
                      : d.allergens.length
                        ? `Contains ${d.allergens.map(label).join(", ").toLowerCase()}`
                        : "No listed allergens"}
                  </small>
                </div>
                <div className="dish-card-visual">
                  <FoodImage
                    name={d.name}
                    cuisine={selected.restaurant.cuisine}
                  />
                  {line ? (
                    <Quantity
                      name={d.name}
                      value={line.quantity}
                      disabled={shop.cartBusy || shop.chatBusy}
                      onChange={(n) => shop.editCart(d.id, n, "set")}
                    />
                  ) : (
                    <button
                      className="add-btn"
                      disabled={!d.eligible || shop.cartBusy || shop.chatBusy}
                      onClick={() => shop.editCart(d.id)}
                    >
                      Add <Plus size={15} />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
        {!dishes.length && (
          <div className="empty-state">
            <Search size={32} />
            <h3>No dishes found</h3>
            <p>Try a different search or clear the menu filters.</p>
            <button
              className="text-btn"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
      {shop.cart.items.length > 0 && (
        <div className="menu-cart-bar">
          <span>
            <ShoppingBag size={18} />
            <strong>
              {shop.cart.items.reduce((n, i) => n + i.quantity, 0)} items ·{" "}
              {money(shop.cart.total)}
            </strong>
          </span>
          <button
            onClick={() => {
              close();
              onCart();
            }}
          >
            View cart <ArrowRight size={17} />
          </button>
        </div>
      )}
    </Dialog>
  );
}
