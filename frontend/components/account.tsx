"use client";
import { useState, useCallback } from "react";
import {
  ArrowRight,
  Check,
  Leaf,
  MapPin,
  LocateFixed,
  LoaderCircle,
  LogOut,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import type { Shop } from "../lib/use-shop";
import { ALLERGENS, CITIES, CITY_COORDS, DIETS, type Diet } from "../lib/types";
import { label, profileData } from "../lib/api";
import { Dialog, CloseButton } from "./ui";
export function AccountDialog({
  shop,
  onClose,
  onSignIn,
  requireAddress = false,
  onSaved,
}: {
  shop: Shop;
  onClose: () => void;
  onSignIn: () => void;
  requireAddress?: boolean;
  onSaved?: () => void;
}) {
  const [form, setForm] = useState(profileData(shop.profile)),
    [saving, setSaving] = useState(false),
    [locating, setLocating] = useState(false),
    [error, setError] = useState("");
  const close = useCallback(onClose, [onClose]);
  async function location() {
    setLocating(true);
    setError("");
    if (!navigator.geolocation) {
      setError(
        "Your browser doesn’t support location. Enter your address instead.",
      );
      setLocating(false);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setForm((f) => ({
          ...f,
          lat: p.coords.latitude,
          lng: p.coords.longitude,
        }));
        setLocating(false);
      },
      () => {
        setError(
          "We couldn’t get your location. You can still enter your address manually.",
        );
        setLocating(false);
      },
      { timeout: 10000 },
    );
  }
  return (
    <Dialog
      title={requireAddress ? "Delivery address" : "Your account & preferences"}
      onClose={close}
      kind="account"
    >
      <div className="drawer-title">
        <div>
          <span className="overline">MAKE YOURSELF AT HOME</span>
          <h2>
            {requireAddress
              ? "Where should we deliver?"
              : "Your food, your way."}
          </h2>
        </div>
        <CloseButton onClick={close} label="Close preferences" />
      </div>
      {!requireAddress && (
        <div className="profile-identity">
          <span>
            <UserRound size={23} />
          </span>
          <div>
            <h3>
              {shop.profile.is_guest ? "Hello, food lover." : shop.profile.name}
            </h3>
            <p>
              {shop.profile.email ||
                "Create an account to keep your orders and favourites."}
            </p>
          </div>
          {shop.profile.is_guest && (
            <button className="text-btn" onClick={onSignIn}>
              Sign in <ArrowRight size={15} />
            </button>
          )}
        </div>
      )}
      <form
        className="account-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          setError("");
          try {
            await shop.saveProfile(form);
            close();
            onSaved?.();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setSaving(false);
          }
        }}
      >
        <section>
          <h3>
            <MapPin size={18} /> Delivery address
          </h3>
          <label>
            City
            <select
              value={form.city}
              onChange={(e) => {
                const [lat, lng] = CITY_COORDS[e.target.value];
                setForm({
                  ...form,
                  city: e.target.value,
                  lat,
                  lng,
                  address: "",
                });
              }}
            >
              {CITIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            Complete address
            <textarea
              rows={3}
              autoComplete="street-address"
              placeholder="Flat / house number, building, street and landmark"
              minLength={requireAddress ? 8 : 0}
              required={requireAddress}
              maxLength={500}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </label>
          <button
            className="location-btn"
            type="button"
            onClick={location}
            disabled={locating}
          >
            {locating ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <LocateFixed size={16} />
            )}{" "}
            Use my current location
          </button>
          <p className="field-help">
            Your location helps estimate travel time. Keep your complete address
            above for delivery.
          </p>
        </section>
        <section>
          <h3>
            <Leaf size={18} /> Food preferences
          </h3>
          <label>
            Diet
            <select
              aria-label="Diet"
              value={form.diet}
              onChange={(e) =>
                setForm({ ...form, diet: e.target.value as Diet })
              }
            >
              {Object.entries(DIETS).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Default budget per order (₹)
            <input
              type="number"
              min="1"
              max="100000"
              required
              value={form.budget}
              onChange={(e) =>
                setForm({ ...form, budget: Number(e.target.value) })
              }
            />
          </label>
        </section>
        <section>
          <h3>
            <ShieldCheck size={18} /> Allergens to avoid
          </h3>
          <p className="field-help">
            We’ll block dishes containing these listed allergens.
          </p>
          <div className="allergen-options">
            {ALLERGENS.map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={form.allergens.includes(a)}
                className={form.allergens.includes(a) ? "selected" : ""}
                onClick={() =>
                  setForm({
                    ...form,
                    allergens: form.allergens.includes(a)
                      ? form.allergens.filter((x) => x !== a)
                      : [...form.allergens, a],
                  })
                }
              >
                {form.allergens.includes(a) && <Check size={13} />} {label(a)}
              </button>
            ))}
          </div>
        </section>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary-btn" disabled={saving}>
          {saving ? (
            <LoaderCircle className="spin" size={17} />
          ) : (
            <Check size={17} />
          )}{" "}
          {requireAddress ? "Save delivery address" : "Save preferences"}
        </button>
      </form>
      {shop.token && !requireAddress && (
        <button
          className="logout-btn"
          onClick={() => {
            shop.logout();
            close();
          }}
        >
          <LogOut size={15} /> Sign out
        </button>
      )}
    </Dialog>
  );
}
export function AuthDialog({
  shop,
  onClose,
}: {
  shop: Shop;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"login" | "signup">("signup"),
    [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const close = useCallback(onClose, [onClose]);
  return (
    <Dialog
      title={
        mode === "signup" ? "Create your Twiggy account" : "Sign in to Twiggy"
      }
      onClose={close}
      kind="auth"
    >
      <CloseButton onClick={close} label="Close sign in" />
      <div className="auth-photo">
        <img src="/food/biryani.jpg" alt="A freshly prepared biryani" />
        <span>
          Good food.
          <br />
          Great company.
        </span>
      </div>
      <div className="auth-content">
        <span className="overline">WELCOME TO TWIGGY</span>
        <h2>
          {mode === "signup"
            ? "Your favourites, all in one place."
            : "Good to see you again."}
        </h2>
        <p>
          {mode === "signup"
            ? "Save your preferences. Keep your orders. Make every meal yours."
            : "Sign in for your saved places, preferences and orders."}
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              await shop.authenticate(mode, {
                email,
                password,
                ...(mode === "signup" ? { name } : {}),
              });
              close();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {mode === "signup" && (
            <label>
              Your name
              <input
                name="name"
                autoComplete="name"
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="What should we call you?"
              />
            </label>
          )}
          <label>
            Email address
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete={
                mode === "signup" ? "new-password" : "current-password"
              }
              minLength={mode === "signup" ? 10 : 1}
              maxLength={128}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                mode === "signup" ? "At least 10 characters" : "Your password"
              }
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button className="primary-btn" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="spin" /> : null}
            {mode === "signup" ? "Create account" : "Sign in"}
            <ArrowRight size={17} />
          </button>
        </form>
        <button
          className="auth-switch"
          onClick={() => {
            setMode(mode === "signup" ? "login" : "signup");
            setError("");
          }}
        >
          {mode === "signup"
            ? "Already a member? Sign in"
            : "New to Twiggy? Create an account"}
        </button>
        <button className="guest-link" onClick={close}>
          Continue browsing as a guest
        </button>
      </div>
    </Dialog>
  );
}
