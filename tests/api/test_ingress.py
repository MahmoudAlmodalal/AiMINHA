"""The API accepts client addresses only from authenticated, scoped ingress peers."""

import hashlib
import hmac
import time
from ipaddress import ip_network

import pytest
from test_documents import document_settings as document_settings
from test_documents import signed_client

pytestmark = pytest.mark.django_db
SECRET = "public-synthetic-ingress-proof-for-tests"  # noqa: S105 -- synthetic fixture.


@pytest.fixture(autouse=True)
def ingress_settings(settings):
    settings.INGRESS_SHARED_SECRET = SECRET
    settings.TRUSTED_INGRESS_CIDRS = [ip_network("127.0.0.1/32")]


def headers(address, *, age=0):
    stamp = str(int(time.time()) - age)
    return {
        "HTTP_X_MINHAAI_CLIENT_IP": address,
        "HTTP_X_MINHAAI_INGRESS_TS": stamp,
        "HTTP_X_MINHAAI_INGRESS_PROOF": hmac.new(
            SECRET.encode(), f"{stamp}:{address}".encode(), hashlib.sha256
        ).hexdigest(),
    }


def test_authenticated_clients_have_separate_catalog_buckets(settings):
    client, _ = signed_client()
    settings.CATALOG_PUBLIC_RATE_LIMIT = 1
    assert client.get("/api/v1/scholarships", **headers("198.51.100.1")).status_code == 200
    assert client.get("/api/v1/scholarships", **headers("198.51.100.2")).status_code == 200
    assert client.get("/api/v1/scholarships", **headers("198.51.100.1")).status_code == 429


def test_anonymous_forwarding_headers_cannot_escape_a_direct_client_limit(settings):
    client, _ = signed_client()
    settings.CATALOG_PUBLIC_RATE_LIMIT = 1
    assert (
        client.get("/api/v1/scholarships", HTTP_X_FORWARDED_FOR="198.51.100.1").status_code == 200
    )
    assert (
        client.get("/api/v1/scholarships", HTTP_X_FORWARDED_FOR="198.51.100.2").status_code == 429
    )


@pytest.mark.parametrize(
    "changes",
    [
        {"HTTP_X_MINHAAI_INGRESS_PROOF": "forged"},
        {"HTTP_X_MINHAAI_CLIENT_IP": "198.51.100.8"},
        {"HTTP_X_MINHAAI_INGRESS_TS": "not-a-timestamp"},
    ],
)
def test_forged_ingress_assertions_fail_closed(client, changes):
    response = client.get("/api/v1/health", **(headers("198.51.100.1") | changes))
    assert response.status_code == 400
    assert response.json()["code"] == "INVALID_INGRESS_PROOF"


def test_expired_ingress_assertions_fail_closed(client):
    assert client.get("/api/v1/health", **headers("198.51.100.1", age=60)).status_code == 400


def test_a_valid_assertion_from_an_untrusted_peer_is_ignored(settings):
    client, _ = signed_client()
    settings.CATALOG_PUBLIC_RATE_LIMIT = 1
    assert (
        client.get(
            "/api/v1/scholarships", REMOTE_ADDR="192.0.2.10", **headers("198.51.100.1")
        ).status_code
        == 200
    )
    assert (
        client.get(
            "/api/v1/scholarships", REMOTE_ADDR="192.0.2.10", **headers("198.51.100.2")
        ).status_code
        == 429
    )


def test_login_address_limits_do_not_merge_distinct_authenticated_clients(settings):
    client, _ = signed_client()
    settings.IDENTITY_RATE_LIMIT = 1
    token = client.get("/api/v1/session/csrf").json()["csrf_token"]

    def attempt(address, email):
        return client.post(
            "/api/v1/session/login",
            {"email": email, "password": "wrong"},
            format="json",
            HTTP_X_CSRFTOKEN=token,
            **headers(address),
        )

    assert attempt("198.51.100.1", "first@example.invalid").status_code == 401
    assert attempt("198.51.100.2", "second@example.invalid").status_code == 401
    assert attempt("198.51.100.1", "third@example.invalid").status_code == 429
