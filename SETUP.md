# Turning on driver accounts (Supabase)

FareFlow stores driver accounts, their details, vehicle photos and every fare/expense in
[Supabase](https://supabase.com) (a hosted Postgres database). The free plan comfortably
handles hundreds of drivers using the app at the same time. Until the steps below are done,
the app keeps working exactly as before: data only on the phone, no sign-in.

## 1. Create the project (about 5 minutes)

1. Go to https://supabase.com, sign up (GitHub sign-in is fine) and click **New project**.
2. Name it `fareflow`, set a database password (save it somewhere), pick the region
   **Asia-Pacific (Singapore)** (closest to the Maldives), and create it.

## 2. Create the tables

1. In the project, open **SQL Editor** > **New query**.
2. Paste everything from [`supabase/schema.sql`](supabase/schema.sql) and click **Run**.
   It creates the driver table (`profiles`), the data tables, the private `vehicle-photos`
   storage bucket and the privacy rules (each driver can only see their own data).

## 3. Let drivers sign in with their mobile number

Open **Authentication** > **Sign In / Providers** > **Email** and turn **off**
"Confirm email", then **Save**. Drivers sign in with mobile number + password; no email
or SMS is sent, so this costs nothing.

## 4. Connect the app

1. Open **Project Settings** > **API Keys** (or **Data API**) and copy:
   - the **Project URL** (looks like `https://abcdefgh.supabase.co`)
   - the **publishable** key (or the **anon public** key on older projects).
     Never use the `service_role` / secret key in the app.
2. Put both into [`config.js`](config.js) and commit. GitHub Pages redeploys in a minute.

## 5. Make yourself admin

Register in the app first, then in **SQL Editor** run (with your own number):

```sql
update public.profiles set is_admin = true where mobile = '+9607771234';
```

Reopen the app: **Settings** now shows **Drivers (admin)** with every registered driver,
search, a CSV export, vehicle photos and a **Reset password** button.

## Where the driver database lives

- **Table Editor** > `profiles`: one row per driver (name, mobile, vehicle number,
  make/model, colour, photo path, joined date, last active). You can edit or export it here.
- **Storage** > `vehicle-photos`: the photos, one folder per driver.
- `trips`: trips from the Android app's Start and End buttons that have no fare yet.
- `records` and `user_settings`: each driver's fares, expenses, shifts and settings.

## Good to know

- Free plan limits: 500 MB database (years of entries for 100 drivers), 1 GB photo storage
  (photos are shrunk to about 200 KB each). A free project pauses after 7 days with no use
  at all; daily driving keeps it awake. The Pro plan removes this if you grow.
- To change a driver's mobile number, update both `profiles.mobile` and the matching user's
  email in **Authentication** > **Users** (`<number without +>@fareflow.internal`).
- Deleting a user in **Authentication** > **Users** also deletes their profile and data.
