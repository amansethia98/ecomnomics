# Staggered side-by-side fetch (3-night validation)

Install these systemd drop-ins only for the three staggered side-by-side nights,
when the box routines and the server must not collide in Swiggy. They move the
triggers to **05:50 IST** and **08:20 IST** (`00:20 UTC` and `02:50 UTC`) and
pass `ECOM_LOGIN_OWNER=0` into the fetch job.

See `docs/self-host-restaurant-ops.md`. Remove the drop-ins after the three
nights, before verifying three straight on-time 05:30 IST starts.
