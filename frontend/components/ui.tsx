"use client";
import { useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import {
  X,
  Plus,
  Minus,
  Check,
  Star,
  Heart,
  Clock,
  ArrowUpRight,
} from "lucide-react";
import type { Restaurant } from "../lib/types";
import { money } from "../lib/api";
import { foodPhoto } from "../lib/food";

export function Dialog({
  title,
  onClose,
  children,
  kind = "",
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  kind?: string;
  wide?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const first = ref.current?.querySelector<HTMLElement>(
      'button,input,select,textarea,[tabindex="0"]',
    );
    first?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key === "Tab") {
        const items = ref.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),select,textarea,[tabindex="0"]',
        );
        if (!items?.length) return;
        const first = items[0],
          last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = old;
      document.removeEventListener("keydown", key);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className={`overlay ${kind}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`dialog ${wide ? "wide" : ""} ${kind}-dialog`}
      >
        <h2 className="sr-only" id={titleId}>
          {title}
        </h2>
        {children}
      </section>
    </div>
  );
}
export function CloseButton({
  onClick,
  label = "Close",
}: {
  onClick: () => void;
  label?: string;
}) {
  return (
    <button className="icon-btn close-btn" aria-label={label} onClick={onClick}>
      <X size={20} />
    </button>
  );
}
export function FoodImage({
  name = "",
  cuisine = "",
  src,
  className = "",
  priority = false,
}: {
  name?: string;
  cuisine?: string;
  src?: string;
  className?: string;
  priority?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={`food-photo ${className}`}>
      <Image
        unoptimized={process.env.NEXT_PUBLIC_API_URL === "same-origin"}
        src={failed ? "/food/thali.jpg" : src || foodPhoto(name, cuisine)}
        alt={`${name || cuisine || "Indian food"} — serving suggestion`}
        fill
        sizes="(max-width:600px) 90vw, (max-width:1000px) 45vw, 360px"
        priority={priority}
        onError={() => setFailed(true)}
      />
    </div>
  );
}
export function DietMark({ type = "veg" }: { type?: string }) {
  return (
    <span
      className={`diet-mark ${type === "nonveg" ? "nonveg" : type === "egg" ? "egg" : ""}`}
      aria-label={
        type === "veg"
          ? "Vegetarian"
          : type === "egg"
            ? "Contains egg"
            : "Non-vegetarian"
      }
    >
      <i />
    </span>
  );
}
export function Rating({ value }: { value: number }) {
  return (
    <span className="rating">
      <Star size={11} fill="currentColor" />
      {value.toFixed(1)}
    </span>
  );
}
export function Quantity({
  name,
  value,
  disabled,
  onChange,
}: {
  name: string;
  value: number;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  return (
    <div className="quantity">
      <button
        disabled={disabled}
        aria-label={`Remove one ${name}`}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={14} />
      </button>
      <span>{value}</span>
      <button
        disabled={disabled || value >= 100}
        aria-label={`Add one ${name}`}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={14} />
      </button>
    </div>
  );
}
export function RestaurantCard({
  restaurant: r,
  saved,
  onSave,
  onOpen,
}: {
  restaurant: Restaurant;
  saved: boolean;
  onSave: () => void;
  onOpen: () => void;
}) {
  return (
    <article className="restaurant-card">
      <div className="restaurant-cover">
        <button
          className="cover-link"
          onClick={onOpen}
          aria-label={`View menu from ${r.name}`}
        >
          <FoodImage cuisine={r.cuisine} />
          <span className="restaurant-cover-gradient" />
          <span className="cover-cuisine">{r.cuisine}</span>
        </button>
        <button
          className={`save-btn ${saved ? "saved" : ""}`}
          aria-label={`${saved ? "Unsave" : "Save"} ${r.name}`}
          aria-pressed={saved}
          onClick={onSave}
        >
          <Heart size={19} fill={saved ? "currentColor" : "none"} />
        </button>
        <div className="delivery-chip">
          <Clock size={12} />
          {r.eta_minutes} mins
        </div>
      </div>
      <div className="restaurant-info">
        <div className="restaurant-name-row">
          <button onClick={onOpen}>
            <h3>{r.name}</h3>
          </button>
          <Rating value={r.rating} />
        </div>
        <p>
          {r.cuisine} <span>·</span> {r.distance_km.toFixed(1)} km away
        </p>
        <div className="restaurant-bottom">
          <span>
            From <strong>{money(r.min_price)}</strong>
          </span>
          <button onClick={onOpen} aria-label={`Browse ${r.name}`}>
            View menu <ArrowUpRight size={14} />
          </button>
        </div>
      </div>
    </article>
  );
}
export function SuccessMark() {
  return (
    <span className="success-mark">
      <Check size={25} />
    </span>
  );
}
