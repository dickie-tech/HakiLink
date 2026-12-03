HAKILINK API CONSOLIDATION PATCH
================================

This patch consolidates the 17 existing API routes into one Vercel
Serverless Function while preserving the existing endpoint URLs.

PATCH CONTENTS
--------------
Frontend/
  vercel.json
  api/
    router.js
    _create-application-draft.js
    _create-firm-verification-draft.js
    ... (all 17 original endpoint files, prefixed with _)
    _lib/
      firebaseAdmin.js

IMPORTANT: BACK UP FIRST
------------------------
1. Make a copy of your current HakiLink2/Frontend/api folder.
2. Keep that backup outside the deployed Frontend folder.

INSTALLATION
------------
1. Extract the ZIP into your HakiLink2 project folder, so the files
   merge into HakiLink2/Frontend/.
2. Confirm that Frontend/api/router.js exists.
3. Confirm that Frontend/vercel.json exists.
4. The 17 old route files currently in Frontend/api must be renamed
   or removed after their underscore-prefixed replacements are present.
   For example:
       create-firm-verification-draft.js
   becomes:
       _create-firm-verification-draft.js

   Do NOT remove:
       api/_lib/firebaseAdmin.js

5. The patch contains all 17 underscore-prefixed handlers. They retain
   their original code and their existing require("./_lib/firebaseAdmin")
   paths. The router loads only the requested handler.

6. The frontend should continue calling the same paths, such as:
       /api/get-firm-verification
       /api/submit-firm-verification
   The rewrites route those requests to api/router.js.

7. Before deploying, inspect the resulting Frontend/api folder. It should
   contain router.js, _lib/, and the underscore-prefixed handler files.
   There should be no old non-underscore endpoint files remaining.

8. Deploy only after checking the final folder structure. Keep your
   backup until the new deployment and API tests pass.

NOTES
-----
- This patch does not change Firebase authentication, authorization,
  Firestore logic, Supabase upload logic, or endpoint response formats.
- The original endpoint implementations are preserved.
- The Vercel rewrite list includes all 17 original endpoint paths,
  including review-lawyer-verification and create-upload-url.
- Ensure the existing Vercel environment variables remain configured.
- Do not share Firebase service-account JSON or Supabase secret keys.
