"""Canonical shipment schema (see docs/data/CANONICAL_SCHEMA.md)."""
import re

FIELDS = [
    "shipment_id", "shipment_date", "order_date", "delivery_date", "courier_name",
    "courier_service", "origin_pincode", "destination_pincode", "payment_mode",
    "order_value", "final_status", "forward_shipping_charge", "return_shipping_charge",
    "cod_charge", "packaging_cost", "other_verified_cost", "ndr_status", "attempt_count",
    "first_attempt_at", "last_attempt_at", "failure_reason", "delivered_at", "rto_at",
    "sku", "quantity",
]
DATE_FIELDS = ["shipment_date", "order_date", "delivery_date"]
DATETIME_FIELDS = ["first_attempt_at", "last_attempt_at", "delivered_at", "rto_at"]
CHARGE_FIELDS = ["forward_shipping_charge", "return_shipping_charge", "cod_charge",
                 "packaging_cost", "other_verified_cost"]
MONEY_FIELDS = ["order_value"] + CHARGE_FIELDS
PINCODE_FIELDS = ["origin_pincode", "destination_pincode"]

STATUSES = ["DELIVERED", "RTO", "PENDING", "CANCELLED", "LOST_DAMAGED", "UNKNOWN"]
RESOLVED = {"DELIVERED", "RTO"}

DEFAULT_STATUS_MAP = {
    "delivered": "DELIVERED",
    "rto": "RTO", "rto delivered": "RTO", "rto initiated": "RTO", "rto in transit": "RTO",
    "returned to origin": "RTO", "return to origin": "RTO", "rto received": "RTO",
    "in transit": "PENDING", "out for delivery": "PENDING", "pickup scheduled": "PENDING",
    "shipped": "PENDING", "ndr": "PENDING", "undelivered": "PENDING", "picked up": "PENDING",
    "pending": "PENDING", "manifested": "PENDING",
    "cancelled": "CANCELLED", "canceled": "CANCELLED", "pickup cancelled": "CANCELLED",
    "lost": "LOST_DAMAGED", "damaged": "LOST_DAMAGED", "destroyed": "LOST_DAMAGED",
}
DEFAULT_PAYMENT_MAP = {
    "cod": "COD", "cash on delivery": "COD", "cash": "COD",
    "prepaid": "PREPAID", "ppd": "PREPAID", "online": "PREPAID", "paid": "PREPAID",
    "upi": "PREPAID", "card": "PREPAID", "razorpay": "PREPAID",
}

# Header aliases for automatic mapping (normalised: lower case, non-alphanumerics -> "_").
ALIASES = {
    "awb": "shipment_id", "awb_code": "shipment_id", "awb_no": "shipment_id",
    "tracking_id": "shipment_id", "waybill": "shipment_id",
    "shipped_date": "shipment_date", "pickup_date": "shipment_date", "manifest_date": "shipment_date",
    "courier": "courier_name", "courier_company": "courier_name", "carrier": "courier_name",
    "logistics_partner": "courier_name", "courier_partner": "courier_name",
    "service": "courier_service", "shipping_mode": "courier_service",
    "pincode": "destination_pincode", "customer_pincode": "destination_pincode",
    "delivery_pincode": "destination_pincode", "pickup_pincode": "origin_pincode",
    "warehouse_pincode": "origin_pincode",
    "payment_method": "payment_mode", "payment": "payment_mode",
    "order_total": "order_value", "product_value": "order_value",
    "status": "final_status", "current_status": "final_status", "shipment_status": "final_status",
    "freight": "forward_shipping_charge", "forward_charges": "forward_shipping_charge",
    "freight_total": "forward_shipping_charge", "shipping_charges": "forward_shipping_charge",
    "rto_charges": "return_shipping_charge", "return_freight": "return_shipping_charge",
    "cod_charges": "cod_charge", "cod_fee": "cod_charge",
    "attempts": "attempt_count", "no_of_attempts": "attempt_count",
    "delivery_attempts": "attempt_count",
    "first_attempt_date": "first_attempt_at", "last_attempt_date": "last_attempt_at",
    "ndr_reason": "failure_reason", "exception_reason": "failure_reason",
    "delivered_date": "delivered_at", "rto_date": "rto_at",
}

PINCODE_RE = re.compile(r"^[1-9][0-9]{5}$")


def norm_header(h: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(h).strip().lower()).strip("_")


_PII_EXACT = {"name", "customer", "full_name", "first_name", "last_name"}
_PII_TOKENS = ("phone", "mobile", "email", "e_mail", "address", "consignee", "contact_no",
               "whatsapp")
_PERSON_WORDS = ("customer", "buyer", "consignee", "receiver", "recipient", "billing", "shipping")


def is_pii_header(h: str) -> bool:
    """True if a column header looks like personal data that must not be supplied."""
    n = norm_header(h)
    if "pincode" in n or "pin_code" in n or n.endswith("zip") or "courier" in n:
        return False
    if n in _PII_EXACT:
        return True
    if any(t in n for t in _PII_TOKENS):
        return True
    if "name" in n and any(w in n for w in _PERSON_WORDS):
        return True
    return False
