# FareFlow

A phone app (PWA) for ride-hailing drivers (Avas ride, Nala Taxi) to track income and expenses in MVR.

- Drivers register with name, mobile number, password and vehicle details (number, make/model, colour, photo)
- Log fares per ride app and route, and expenses by type; Online/Offline shifts that can run past midnight, with breaks that pause the online time. The Android app's floating trip buttons show only during a shift
- Daily / weekly / monthly net profit, goals, calendar, per app, route and expense type
- Bills for customers: a receipt picture for one ride or an A4 PDF invoice for several
- Works offline; each driver's data syncs to their account and to any phone they sign in on
- Admin view in Settings lists all registered drivers (search, CSV, photos, password reset)

Accounts use Supabase; see [SETUP.md](SETUP.md). Without Supabase keys in `config.js` the app runs phone-only.

Open the GitHub Pages link on your phone, then "Add to Home Screen" to install.

After merging, GitHub Pages redeploys the site in about 2 minutes.
