# nginx and TRUST_PROXY: the real client IP and upload size

The api limits sign-up (`SIGNUP_RATE_LIMIT_MAX` per `SIGNUP_RATE_LIMIT_WINDOW_S`) and login attempts
per client IP address. If the api reads the wrong IP, many users share one counter and a few
attempts block everyone. `TRUST_PROXY` tells the api which proxy it may believe when it reads the
client IP from the `X-Forwarded-For` header.

## Where it is set

`TRUST_PROXY` is an environment variable of the api (the same env file as the other api
settings). It is passed to Express `trust proxy` in `apps/api/src/app.setup.ts`. It is off when
not set.

## Which value to use

| How the api is reached | Value |
|---|---|
| Local development, requests go straight to the api | not set (off) |
| nginx on the same VPS forwards requests to the api | `loopback` |
| A proxy on another machine | its IP or CIDR, for example `10.0.0.5` |
| A chain of proxies | the number of hops, for example `2` |

`true` is refused at start-up: with it, a client could write its own `X-Forwarded-For` and fake
its IP to get around the rate limits.

## Cloudflare in front of nginx (our VPS setup)

The production path is Cloudflare → nginx → api (spec 001 plan, R13). With only
`TRUST_PROXY=loopback`, the api trusts nginx but not Cloudflare, so the IP it sees is a
**Cloudflare edge IP**, not the user's IP. All users then share a few counters.

Fix it in nginx, and keep `TRUST_PROXY=loopback` for the api:

```nginx
# in http { } or server { }
set_real_ip_from 173.245.48.0/20;   # repeat for every Cloudflare range, see links below
real_ip_header CF-Connecting-IP;

# in the location that forwards to the api
proxy_set_header X-Forwarded-For $remote_addr;
```

After this, nginx's `$remote_addr` is the real client IP, and the api receives it.

Get the current Cloudflare ranges when you configure nginx, because they can change:

- https://www.cloudflare.com/ips-v4
- https://www.cloudflare.com/ips-v6

Only accept `CF-Connecting-IP` from Cloudflare ranges (that is what `set_real_ip_from` does). If
the origin can be reached directly, a client could send that header itself.

## Upload size for learner audio files (spec 004)

Learners upload one audio file with `POST /api/videos/audio` (multipart). The api refuses a
file larger than `LEARNER_AUDIO_MAX_MB` (default 50) with `413 file_too_large`. It allows 1 MB
more than that for the multipart headers. nginx has its own body limit (`client_max_body_size`,
1 MB by default), so without a change nginx refuses most audio files before the api sees them.

Set it for this path only, to `LEARNER_AUDIO_MAX_MB` + 1 MB:

```nginx
# in server { }, next to the location that forwards to the api
location = /api/videos/audio {
    client_max_body_size 51m;   # LEARNER_AUDIO_MAX_MB (50) + 1 MB
    limit_conn audio_upload 2;  # at most 2 open uploads per client address
    # same proxy_pass and proxy_set_header lines as the main api location
}
```

`limit_conn` needs a zone in `http { }`, keyed on the real client address (see the Cloudflare
section above, so `$binary_remote_addr` is the learner and not Cloudflare):

```nginx
# in http { }
limit_conn_zone $binary_remote_addr zone=audio_upload:1m;
```

The api has its own limits too: one upload at a time per learner (`409 upload_in_progress`)
and `LEARNER_UPLOAD_MAX_CONCURRENT` in total (`503 upload_busy`). The nginx limit stops a
client before the api reads anything.

When you change `LEARNER_AUDIO_MAX_MB`, change this value too. Other api paths keep the small
default limit.

## How to check

From two different networks (for example home Wi-Fi and a phone on mobile data), make 5 failed
sign-up attempts from the first one. The 6th attempt from that network must get `429`, and the
second network must still be able to sign up. If the second network is also blocked, the api is
not seeing the real client IP.

## Status

The real nginx config on the VPS has not been reviewed against this note yet.
