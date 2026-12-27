"""Conservative Hinglish normalization and application reply templates; no model charge."""

import re


def normalize_hinglish(message):
    text = message.strip().casefold().translate(str.maketrans("०१२३४५६७८९", "0123456789"))
    if re.fullmatch(r"(?:haan|han|haanji|hanji|ha|हाँ|हां|जी हाँ|हाँ जी)[.!\s]*", text):
        return "yes"
    if not re.search(
        r"[\u0900-\u097f]|\b(?:bhai|yaar|mujhe|mere liye|ise|isko|isey|hoon|hun|teekha|tikha|chahiye|chahie|dikhao|kahan|kahaan|nahi|nahin|bina|mangao|mangwao|mangwa do|rupaye|rupe|ke andar|se kam|kar do|kardo|ek|teen|chaar|paanch)\b|\bdo (?=paneer|chicken|biryani|dosa|idli|rice|noodles)",
        text,
    ):
        return text
    # Recognized phrases only: unfamiliar language remains for the typed provider planner.
    translations = {
        "कम तीखा": "mild",
        "कर दो": "",
        "नहीं चाहिए": "nahi",
        "मुझे": "i want",
        "कुछ": "something",
        "शाकाहारी": "vegetarian",
        "मूंगफली": "peanut",
        "पनीर": "paneer",
        "बिरयानी": "biryani",
        "डोसा": "dosa",
        "जैन": "jain",
        "बिना": "without",
        "तीखा": "spicy",
        "ऑर्डर": "order",
        "दूध": "dairy",
        "ग्लूटेन": "gluten",
        "अंडा": "egg",
        "रुपये": "rupees",
        "चाहिए": "please",
        "नहीं": "nahi",
        "दो": "two",
        "तीन": "three",
        "एक": "one",
    }
    for old, new in translations.items():
        text = text.replace(old, new)
    for pattern, replacement in [
        (r"\b(?:mera|mere) order (?:kahan|kahaan) (?:hai|he)\b", "track my order"),
        (r"\border ka status\b", "order status"),
        (r"\b(?:mera|mere) cart dikhao\b", "show my cart"),
        (r"\bmenu dikhao\b", "show menu"),
        (
            r"\b(?:ise|isko|isey|quantity)\s+(ek|do|teen|chaar|char|paanch|\d+)\s+(?:kar do|kardo)\b",
            lambda match: (
                "make it "
                + {
                    "ek": "one",
                    "do": "two",
                    "teen": "three",
                    "chaar": "four",
                    "char": "four",
                    "paanch": "five",
                }.get(match[1], match[1])
            ),
        ),
        (r"\b(?:ise|isko) double (?:kar do|kardo)\b", "double it"),
        (
            r"\b(paneer|chicken|dosa|biryani) ki jagah kuch kam (?:teekha|tikha|spicy)\b",
            r"swap \1 for something less spicy",
        ),
        (r"\b(\d+)\s*(?:rupaye|rupe|rupees|rs)?\s*(?:ke andar|se kam|tak)\b", r"under \1"),
        (
            r"\b(peanuts?|dairy|milk|egg|gluten|soy|shellfish|fish|tree nuts?)\s*(?:bilkul\s+)?(?:nahi|nahin|nai)\b",
            r"no \1",
        ),
        (r"\b(peanuts?|dairy|milk|egg|gluten|soy|shellfish|fish) ke bina\b", r"without \1"),
        (r"\bnon[ -]?veg\s+(?:nahi|nahin)\b", "vegetarian"),
        (r"\b(?:kam teekha|kam tikha|kam spicy)\b", "mild"),
        (r"\b(?:mangwa do|mangwao|mangao)\b", "order"),
        (r"\b(?:kar do|kardo|de do|la do)\b", ""),
        (r"\b(?:mujhe|mere liye)\b", "i want"),
        (r"\b(?:bhai|yaar|ji|chahiye|chahie)\b", "please"),
        (r"\b(?:main|mein)\b", "i am"),
        (r"\b(?:hoon|hun|hu)\b", ""),
        (r"\b(?:teekha|tikha)\b", "spicy"),
        (r"\bkhana\b", "food"),
        (r"\bkuch\b", "something"),
        (r"\baccha\b", "nice"),
        (r"\bbina\b", "without"),
        (r"\bdikhao\b", "show"),
        (r"\bek\b", "one"),
        (r"\bteen\b", "three"),
        (r"\b(?:char|chaar)\b", "four"),
        (r"\bpaanch\b", "five"),
        (r"\bdo\s+(?=paneer|chicken|biryani|dosa|idli|rice|noodles|kar|$)", "two "),
    ]:
        text = re.sub(pattern, replacement, text)
    return re.sub(r"\s+", " ", text).strip()


def localize(text, language="en"):
    if language != "hinglish" or not text:
        return text
    ready = re.match(r"Your cart is ready: ₹([\d,.]+), approximately (\d+) minutes\.", text)
    if ready:
        return (
            f"Aapka cart ready hai: ₹{ready[1]}, lagbhag {ready[2]} minutes. "
            + ("Yeh aapke default budget se zyada hai. " if "exceeds your default budget" in text else "")
            + "Preview check karke “haan” ya “yes” bhejein."
        )
    if "above ₹2,000" in text:
        return "Yeh order ₹2,000 se zyada hai. Is amount ko approve karne ke liye ek baar aur “haan” ya “yes” bhejein."
    if text.startswith("Order placed!"):
        return text.replace("Order placed! Your order is", "Order place ho gaya! Aapka order hai").replace(
            "I’ll keep you updated here.", "Updates yahin milenge."
        )
    if text.startswith("No matching safe dish"):
        return "Aapki city mein in requirements ke saath koi safe matching dish available nahi hai. Koi doosri dish ya cuisine try karein?"
    if text.startswith("I cannot add") or text.startswith("That dish does not fit"):
        return (
            "Yeh dish aapki allergy ya diet restrictions se match nahi karti. Koi safe alternative chahiye?"
        )
    if text.startswith("That preview has expired"):
        return "Yeh preview expire ho gaya hai. Confirm karne se pehle naya cart preview maangein."
    if text.endswith("?") and text.startswith(
        ("What are you craving", "Which dish would", "Which dish in", "Your cart is empty")
    ):
        return "Kaunsi dish ya cuisine chahiye, ya koi budget hai?"
    return text
