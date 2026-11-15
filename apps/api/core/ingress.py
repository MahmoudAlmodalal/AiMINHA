"""Authenticate address assertions from configured ingress peers, never browser headers."""

import hashlib
import hmac
import ipaddress
import re
import time
from typing import Any

from django.conf import settings


def client_address(request: Any) -> str:
    # Missing peer metadata shares one bucket; this address is never a listener.
    peer_text = request.META.get("REMOTE_ADDR") or "0.0.0.0"  # noqa: S104
    peer = ipaddress.ip_address(peer_text)
    if isinstance(peer, ipaddress.IPv6Address) and peer.ipv4_mapped:
        peer = peer.ipv4_mapped
    trusted = any(peer in network for network in settings.TRUSTED_INGRESS_CIDRS)
    if not trusted or not any(
        key in request.META
        for key in (
            "HTTP_X_MINHAAI_CLIENT_IP",
            "HTTP_X_MINHAAI_INGRESS_TS",
            "HTTP_X_MINHAAI_INGRESS_PROOF",
        )
    ):
        return str(peer)
    client_ip_str = request.META.get("HTTP_X_MINHAAI_CLIENT_IP", "")
    ingress_ts_str = request.META.get("HTTP_X_MINHAAI_INGRESS_TS", "")
    proof = request.META.get("HTTP_X_MINHAAI_INGRESS_PROOF", "")
    secret = settings.INGRESS_SHARED_SECRET
    if (
        not secret
        or not re.fullmatch(r"[0-9]{1,12}", ingress_ts_str)
        or not re.fullmatch(r"[a-f0-9]{64}", proof)
        or abs(time.time() - int(ingress_ts_str)) > 30
    ):
        raise ValueError("Invalid ingress proof")
    address = ipaddress.ip_address(client_ip_str)
    expected = hmac.new(
        secret.encode(), f"{ingress_ts_str}:{client_ip_str}".encode(), hashlib.sha256
    ).hexdigest()
    if not hmac.compare_digest(proof, expected):
        raise ValueError("Invalid ingress proof")
    return str(address)
