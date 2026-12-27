from typing import Literal
from pydantic import BaseModel, Field, EmailStr, ConfigDict, model_validator

Diet = Literal["veg", "jain", "eggetarian", "nonveg"]
CITIES = {
    "Bengaluru": (12.9716, 77.5946),
    "Mumbai": (19.076, 72.8777),
    "Delhi": (28.6139, 77.209),
    "Hyderabad": (17.385, 78.4867),
    "Chennai": (13.0827, 80.2707),
    "Pune": (18.5204, 73.8567),
}
ALLERGENS = {"peanut", "tree_nut", "dairy", "egg", "gluten", "soy", "shellfish", "fish", "sesame"}


def normalize_allergen(v: str):
    v = v.lower().strip().replace("-", "_").replace(" ", "_")
    return {
        "peanuts": "peanut",
        "tree_nuts": "tree_nut",
        "milk": "dairy",
        "eggs": "egg",
        "nuts": "tree_nut",
        "soya": "soy",
        "wheat": "gluten",
    }.get(v, v)


class Profile(BaseModel):
    model_config = ConfigDict(extra="forbid")
    diet: Diet = "veg"
    allergens: list[str] = Field(default_factory=list, max_length=30)
    city: str = "Bengaluru"
    budget: int = Field(default=500, ge=1, le=100000)
    address: str = Field(default="City centre (demo delivery address)", max_length=500)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def clean(self):
        cities = {k.lower(): k for k in CITIES}
        if self.city.lower() not in cities:
            raise ValueError("Choose one of the six supported cities")
        self.city = cities[self.city.lower()]
        self.allergens = sorted(set(normalize_allergen(x) for x in self.allergens))
        if any(x not in ALLERGENS for x in self.allergens):
            raise ValueError("Unsupported allergen; choose from " + ", ".join(sorted(ALLERGENS)))
        if (self.lat is None) != (self.lng is None):
            raise ValueError("Provide both lat and lng")
        if self.lat is None:
            self.lat, self.lng = CITIES[self.city]
        return self


class Signup(BaseModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    name: str = Field(min_length=1, max_length=80)
    profile: Profile = Field(default_factory=Profile)


class Login(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class TokenOut(BaseModel):
    token: str


class CartChange(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=0, le=100)
    operation: Literal["add", "set", "remove", "replace"] = "add"
    replace_dish_id: str | None = None


class CartLine(BaseModel):
    dish_id: str
    restaurant_id: str
    restaurant_name: str
    name: str
    quantity: int
    unit_price: float
    line_total: float
    veg_type: str
    jain_friendly: bool
    allergens: list[str]
    spice_level: int
    eta_minutes: int


class CartOut(BaseModel):
    items: list[CartLine]
    total: float
    total_paise: int
    delivery_fee: float = 0
    eta_minutes: int
    version: int
    budget: int
    over_budget: bool
    high_value: bool
    safety_notes: list[str] = Field(default_factory=list)


class DishOut(BaseModel):
    id: str
    restaurant_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: list[str]
    price: float
    prep_minutes: int
    rating: float
    eta_minutes: int
    eligible: bool
    blocked_reason: str | None = None


class RestaurantOut(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    rating: float
    is_open: bool
    price_band: int
    distance_km: float
    eta_minutes: int
    min_price: float
    matching_dishes: int
    max_dish_rating: float = 5.0


class SearchOut(BaseModel):
    restaurants: list[RestaurantOut]
    total: int


class MenuOut(BaseModel):
    restaurant_id: str
    restaurant_name: str
    dishes: list[DishOut]


class PreviewOut(BaseModel):
    confirmation_id: str
    expires_at: float
    cart: CartOut
    requires_high_value_approval: bool
    requires_budget_approval: bool
    message: str


class PlaceInput(BaseModel):
    confirmation_id: str
    high_value_approved: bool = False
    budget_approved: bool = False


class OrderOut(BaseModel):
    order_id: str
    status: str
    created_at: float
    cart: CartOut
    history: list[dict]
    delivery: dict = Field(default_factory=dict)


class ChatInput(BaseModel):
    allow_fallback: bool = True
    language: Literal["en", "hinglish"] = "en"
    message: str = Field(min_length=1, max_length=4000)
    conversation_id: str | None = None
    provider: Literal["groq", "gemini", "openai"] | None = None


class ReorderInput(BaseModel):
    replace_cart: bool = False


class GroupCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    restaurant_id: str = Field(min_length=1, max_length=12)
    name: str = Field(default="A meal together", min_length=1, max_length=80)
    display_name: str = Field(default="Host", min_length=1, max_length=60)


class GroupJoin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    invite_token: str = Field(min_length=24, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    display_name: str = Field(min_length=1, max_length=60)


class GroupChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dish_id: str = Field(min_length=1, max_length=12)
    quantity: int = Field(ge=0, le=100)
    contributor_id: str | None = Field(default=None, max_length=36)


class GroupPrepare(BaseModel):
    model_config = ConfigDict(extra="forbid")
    replace_cart: bool = False
