/* FareFlow cloud settings. Fill these in to turn on driver accounts (see SETUP.md).
   Both values are safe to publish: the database only lets each driver reach their own data.
   Leave them empty and the app works on this phone only, with no sign-in. */
window.FAREFLOW_CONFIG = {
  supabaseUrl: '',  // e.g. 'https://abcdefgh.supabase.co'
  supabaseKey: '',  // the "publishable" (or "anon public") key from Project Settings > API Keys
};
