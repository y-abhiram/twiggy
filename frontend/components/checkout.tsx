"use client";
import { useState, useEffect } from "react";
import {
  ArrowLeft,
  ArrowRight,
  MapPin,
  ShieldCheck,
  Wallet,
  Check,
  Clock,
  LoaderCircle,
  TriangleAlert,
  ChevronRight,
} from "lucide-react";
import type { Shop } from "../lib/use-shop";
import type { Order } from "../lib/types";
import { money } from "../lib/api";
import { FoodImage, DietMark } from "./ui";
export function Checkout({
  shop,
  onBack,
  onAddress,
  onPlaced,
}: {
  shop: Shop;
  onBack: () => void;
  onAddress: () => void;
  onPlaced: (o: Order) => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const preview = shop.preview;
  const stale =
    !preview ||
    preview.expires_at * 1000 < now ||
    preview.cart.version !== shop.cart.version;
  const validAddress =
    !!shop.profile.address &&
    shop.profile.address.length >= 8 &&
    !/demo delivery|city centre/i.test(shop.profile.address);
  async function confirm() {
    const result = await shop.sendChat("yes");
    if (result?.order) onPlaced(result.order);
  }
  return (
    <section className="checkout-page">
      <button className="back-link" onClick={onBack}>
        <ArrowLeft size={17} /> Back to your food
      </button>
      <div className="checkout-heading">
        <span className="overline">ONE STEP FROM SOMETHING GOOD</span>
        <h1>Let’s make it a meal.</h1>
        <p>Review your address, your picks and your total.</p>
      </div>
      <div className="checkout-grid">
        <div className="checkout-details">
          <section className="checkout-section">
            <div className="step-number">
              <MapPin size={20} />
            </div>
            <div className="checkout-section-content">
              <div className="checkout-section-title">
                <h2>Delivery address</h2>
                <button className="text-btn" onClick={onAddress}>
                  Change
                </button>
              </div>
              {validAddress ? (
                <>
                  <strong>{shop.profile.city}</strong>
                  <p>{shop.profile.address}</p>
                  <span className="verified-text">
                    <Check size={13} /> Address saved
                  </span>
                </>
              ) : (
                <>
                  <p>
                    Add your complete address so your meal knows where to go.
                  </p>
                  <button className="secondary-btn" onClick={onAddress}>
                    Add delivery address <ArrowRight size={15} />
                  </button>
                </>
              )}
            </div>
          </section>
          <section className="checkout-section">
            <div className="step-number">
              <ShieldCheck size={20} />
            </div>
            <div className="checkout-section-content">
              <h2>Prepared around your preferences</h2>
              <p>
                {shop.profile.diet === "nonveg"
                  ? "No dietary restriction"
                  : shop.profile.diet === "veg"
                    ? "Vegetarian meals"
                    : shop.profile.diet === "jain"
                      ? "Jain-friendly meals"
                      : "Eggetarian meals"}
                {shop.profile.allergens.length
                  ? ` · Avoiding ${shop.profile.allergens.join(", ").replaceAll("_", " ")}`
                  : " · No saved allergen exclusions"}
              </p>
              <span className="verified-text">
                <Check size={13} /> Items checked before checkout
              </span>
            </div>
          </section>
          <section className="checkout-section">
            <div className="step-number">
              <Wallet size={20} />
            </div>
            <div className="checkout-section-content">
              <h2>Payment</h2>
              <div className="payment-option">
                <span className="radio-check" />
                <div>
                  <strong>Pay on delivery</strong>
                  <p>No payment is collected online.</p>
                </div>
                <Wallet size={21} />
              </div>
              <p className="sandbox-note">
                This is a test order with simulated delivery. No real restaurant
                or courier will be contacted.
              </p>
            </div>
          </section>
        </div>
        <aside className="checkout-bill">
          <div className="checkout-restaurant">
            <FoodImage name={shop.cart.items[0]?.name} />
            <div>
              <small>ORDERING FROM</small>
              <h3>
                {shop.cart.items[0]?.restaurant_name || "Your restaurant"}
              </h3>
              <span>
                <Clock size={12} />
                {shop.cart.eta_minutes} min estimated
              </span>
            </div>
          </div>
          <div className="checkout-items">
            {shop.cart.items.map((i) => (
              <div key={i.dish_id}>
                <DietMark type={i.veg_type} />
                <span>
                  {i.quantity} × {i.name}
                </span>
                <strong>{money(i.line_total)}</strong>
              </div>
            ))}
          </div>
          <div className="bill">
            <div>
              <span>Item total</span>
              <span>{money(shop.cart.total)}</span>
            </div>
            <div>
              <span>Delivery fee</span>
              <span className="green">FREE</span>
            </div>
            <div className="bill-total">
              <strong>Total to pay</strong>
              <strong>{money(shop.cart.total)}</strong>
            </div>
          </div>
          {shop.cart.over_budget && (
            <p className="budget-alert">
              Your total exceeds your {money(shop.profile.budget)} default
              budget. Confirming approves this amount.
            </p>
          )}
          {shop.approvalRequired && (
            <div className="high-value-warning" role="alert">
              <TriangleAlert size={22} />
              <div>
                <strong>One more check: {money(shop.cart.total)}</strong>
                <p>
                  This order is above ₹2,000. Please confirm again to approve
                  the higher total.
                </p>
              </div>
            </div>
          )}
          {stale ? (
            <button
              className="primary-btn"
              disabled={shop.cartBusy}
              onClick={() => shop.checkout()}
            >
              {shop.cartBusy ? (
                <LoaderCircle className="spin" size={17} />
              ) : null}
              Refresh order preview <ArrowRight size={17} />
            </button>
          ) : (
            <button
              className="primary-btn confirm-order"
              disabled={!validAddress || shop.chatBusy || shop.cartBusy}
              onClick={confirm}
            >
              {shop.chatBusy ? (
                <LoaderCircle className="spin" size={17} />
              ) : null}
              {shop.approvalRequired
                ? "Yes, approve this amount"
                : "Yes, confirm order"}{" "}
              <ArrowRight size={17} />
            </button>
          )}
          <p className="checkout-consent">
            {stale
              ? "A fresh preview is needed before you confirm."
              : "Nothing is ordered until you confirm. Your preview is valid for 5 minutes."}
          </p>
          {!validAddress && (
            <button className="text-btn address-required" onClick={onAddress}>
              Add your address to continue <ChevronRight size={13} />
            </button>
          )}
        </aside>
      </div>
    </section>
  );
}
