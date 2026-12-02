# OpenDSA-Node

OpenDSA-Node is a dockerized Node.js server for the OpenDSA eTextbook system. It uses LTI 1.3 (with support for LTI 1.1) to serve OpenDSA content to Learning Management Systems such as Canvas or Moodle. This repository uses the OpenDSA frontend content repository ([OpenDSA](https://github.com/OpenDSA/OpenDSA)).

OpenDSA-Node is intended to be a direct replacement for the two repositories that implement the Ruby/Rails version of the OpenDSA server: OpenDSA-LTI and OpenDSA-DevStack.

## Instructions

Clone repository, ensure docker is installed, run docker compose up --build

### Running with the opendsa compiler locally

`docker compose up --build` also starts `opendsa`, the OpenDSA book
compiler/serving container, wired up the same way as the Discovery
deployment:

- `opendsa` source comes from the sibling `OpenDSA-DevStack` checkout
  (`../OpenDSA-DevStack/opendsa`). Override with `OPENDSA_SRC=/path/to/OpenDSA`
  if yours lives elsewhere.
- The compile config handoff uses `./.opendsa-shared/` on the host, which
  stands in for the k8s `emptyDir`: the backend writes
  `config/temp/<file>.json` to `/mnt/opendsa-shared`, and that same directory
  is mounted at `/opendsa/config/temp` for the compiler. The directory is
  gitignored and safe to delete.
- `opendsa` is published on `:8080` for direct compiler/static access.
  It uses the same scoped Flask app as the k8s image
  (`k8s/opendsa/app.py` bind-mounted over the upstream `app.py`), so
  `/healthz`, `/api/configure/`, `/api/simple2full/`, and the static-serving
  rules match production.
- The Vite dev server on `:5173` is the local equivalent of the k8s ingress.
  It proxies `/api`, `/odsa_`, and `/course_offerings` to the backend and
  `/Books`, `/OpenDSA`, `/lib`, `/AV`, `/DataStructures`, `/Exercises`,
  `/khan-exercises`, and `/Metadata/inlineav` to opendsa. Use
  `http://localhost:5173` as the public origin for local LTI launch/keyset
  URLs and for `BOOKS_PUBLIC_URL`; this keeps the LTI redirect to
  `/Books/...`, the legacy `/OpenDSA` book assets, and exercise attempt
  requests on one origin.
- Compiled books are written to
  `../OpenDSA-DevStack/opendsa/Books/<org>/<course>/<term>/<label>/` on the
  host. They can be viewed through the Vite origin
  (`http://localhost:5173/Books/...`) or directly against the opendsa
  container (`http://localhost:8080/Books/...`).
- Unlike k8s, `CONFIG_API_LINK` points at `http://opendsa:8080/...` instead of
  `localhost`, because the compiler is a separate container here rather than a
  sidecar in the backend Pod.

For a clean local LTI test, reset and seed the database for one protocol:

```bash
# LTI 1.3: pass the Canvas developer-key client id
npm run db:reset:lti -w apps/backend -- \
  --protocol 1.3 --client-id <canvas-client-id>

# LTI 1.1: uses the consumer key/secret from apps/backend/.env
npm run db:reset:lti -w apps/backend -- --protocol 1.1
```

The script stops backend/web, resets and seeds the database, registers the 1.3
platform when needed, and prints the tunnel/Canvas URLs to update next.

To exercise the handoff without the course-generation route (which also needs
Canvas credentials and seeded data), drop a minimal config into the shared dir
and hit the compiler directly:

```bash
mkdir -p .opendsa-shared/config/temp
cat > .opendsa-shared/config/temp/smoke.json <<'JSON'
{
  "title": "Local Smoke Test",
  "desc": "Backend to opendsa handoff check",
  "build_dir": "Books",
  "lang": "en",
  "code_dir": "SourceCode/",
  "build_JSAV": false,
  "suppress_todo": true,
  "LMS_url": "http://localhost:3000",
  "course_id": 1,
  "chapters": {
    "Preface": {
      "Intro": { "long_name": "Introduction", "sections": {} }
    }
  }
}
JSON
curl -sS -X POST http://localhost:8080/api/configure/ \
  -d config_file_path=config/temp/smoke.json \
  -d build_path=Smoke/Handoff \
  -d rake=false
```

A successful response is `{"ok": true, "message": 0, ...}`; the compiled book
lands in `../OpenDSA-DevStack/opendsa/Books/Smoke/Handoff/html/` and is served
at `http://localhost:8080/Books/Smoke/Handoff/html/index.html`. Note that
`message` is configure.py's exit code, so `ok: true` with a non-zero `message`
is still a failed compile — read `stderr_compressed` in the response.

The `LMS_url`/`course_id` fields are required for the LTI postprocessing step
that the backend triggers (`rake=false` only skips standalone modules), and
modules need at least `"sections": {}`. The shipped configs in a DevStack
checkout can be older than the OpenDSA code and fail validation, so they are
not a reliable smoke test.

## Project Structure (WIP)

Built using Typescript, with Node and Express for the API layer and React and Vite for the course management web UI.
The Web UI React code and Express API layer are each in their own workspaces (web and backend, respectively). The React code is compiled by Vite and served by the Express backend.
The OpenDSA frontend repo will also be included at this level for the backend to draw from to compile books and serve precompiled html for the exercises.
A MySQL server image is started up by docker compose for development profiles, but will be hosted seperately in prod.

Plan to use LTIjs for lti 1.3 authentication management
Plan to use Passport.js for web app login authentication
Plan to use Prisma as an ORM


### Local Database Setup

1. Start MySQL from the repository root:

   ```bash
   docker compose up -d mysql
   ```

2. Navigate to the backend and install dependencies:

   ```bash
   cd apps/backend
   npm install
   ```

3. Create `apps/backend/.env` with:

   ```env
   DATABASE_URL="mysql://root:secret@localhost:3306/lti_db"
   ```

4. Apply the database migrations and generate the Prisma client:

   ```bash
   npx prisma migrate dev
   npx prisma generate
   ```

5. Populate the database with sample data:

   ```bash
   npx tsx prisma/seed.ts
   ```

   This seeds a demo organization and CS 1114 course, 50 academic students,
   three staff, five 2023 terms, two dummy LMS instances, six course offerings,
   318 enrollments, and a sample OpenDSA book (`CS 1114 OpenDSA Book`) with
   chapters, modules, sections, and exercises.

   To seed the book with a real Canvas testing course and API key, set the
   following in `apps/backend/.env` before running `npx tsx prisma/seed.ts`:

   ```env
   SEED_CANVAS_URL="https://canvas.instructure.com"
   SEED_CANVAS_COURSE_ID="12345"
   SEED_CANVAS_API_KEY="your_canvas_api_token"
   ```

   The seed output logs the `instBookId` and `instructorUserId` so you can test
   course generation via:

   ```bash
   curl -X POST http://localhost:3000/api/inst_books/<instBookId>/generate_course \
     -H "Content-Type: application/json" \
     -d '{"userId": <instructorUserId>}'
   ```

   For local development only; rerun one seed process at a time to reuse existing data.

6. Optionally, inspect the database:

   ```bash
   npx prisma studio
   ```

The course-offering form follows the legacy save-then-generate flow: Submit creates or reuses an offering matching course, term, label, and LMS instance, then opens its details page. Reused offerings keep their existing book and Canvas course ID; a different label may target the same Canvas course. Only the separate **Generate Canvas Course** button and confirmation invoke Canvas synchronization and compilation. Local generation uses the signed-in instructor’s Canvas API token without LTI registration; direct book links do not provide student authentication or grade return. The **Create New Textbook** form saves a standalone offering using `TEXTBOOK` (or the existing `seed-TEXTBOOK` alias), clones the selected book, and assigns the signed-in instructor; the resulting details page offers **Compile Textbook**, which compiles it without Canvas and returns an **Open compiled book** link.

Password login is available at `/login` using Passport and encrypted `iron-session` cookies with an eight-hour login lifetime. Set a stable `SESSION_SECRET` (at least 32 characters) to preserve logins across backend restarts; logout clears the browser cookie, while copied cookies remain usable until expiry. Set your own `SEED_AUTH_PASSWORD` in the ignored backend `.env` and rerun the seed to initialize empty staff passwords, then sign in as `seed-academic-instructor@example.com` or `seed-academic-admin@example.com`. Optional `PASSWORD_PEPPER` matches Devise's password-plus-pepper bcrypt hashing (cost 10); seed and login must use the same value. Setting or changing it requires resetting existing test passwords; the seed never overwrites existing hashes. Bcrypt uses only the first 72 bytes of the combined password and pepper. Creation and generation use the signed-in user's permissions/Canvas credentials. Production requires a configured session secret and HTTPS; set `TRUST_PROXY_HOPS=1` only for the direct trusted ingress path (0 locally). See [Discovery auth setup](k8s/README.md#password-authentication). The signup API (`POST /api/auth/signup`) accepts `email`, `password`, and `password_confirmation`, requires CSRF, and creates a Regular User with automatic login; password reset, remember-me, and legacy account migration remain deferred.

Sign up at `/signup`; successful signup opens `/profile` to edit first name, last name, and timezone. The signed-in navigation name also opens this page. Profile APIs are authenticated: `GET /api/profile`, `PATCH /api/profile` (CSRF required), and `GET /api/profile/time-zones`. Updates accept only `first_name`, `last_name`, and `time_zone_id`; email is read-only, and avatar/role changes are excluded.

The administrator dashboard at `/admin` uses React-admin to browse Organizations,
Terms, Courses, Course Offerings, Books, Users, and Global Roles from the database, with sorting, pagination, and record details. These
screens and their `/api/admin` endpoints require administrator access, except LMS Accesses as described below. Administrators
can create/edit Organizations, Terms, Courses, Course Offerings, Course Roles,
Late Policies, LMS Types, and LMS Instances, and edit users’ names, email, and assigned global
role. Offering creation enrolls the creator as instructor; offering edits clear
linked books’ compilation timestamps. These saves do not compile or call Canvas.
LMS Instance forms support LTI settings and generate RSA keys for new LTI 1.3
configurations. Shared secrets/private keys are write-only; blank values on edit
preserve stored credentials. Built-in
course-role names can change, but their permission flags cannot. Enrollment uses
Node’s existing stable IDs (Instructor 1, Student 2); the seed preserves renamed
roles. These differ from Rails’ IDs and must be mapped during migration. Its homepage shows the 20 latest sign-ins and the current term’s offerings
with their first instructor. As in Rails, it falls back to the earliest term when
none is active. User deletion, role-definition editing, and error reports remain deferred.

User login tracking follows Devise's current/previous convention: successful
password logins, automatic signup login, and verified LTI sign-ins increment
`sign_in_count` and rotate `current_sign_in_at`/`last_sign_in_at` and their IPs.
On the first login both timestamps match. The admin Users screen displays these
metrics; failed logins and session restoration do not update them. New signup
and LTI accounts receive creation/update timestamps; missing historical dates
are not backfilled.

LMS Accesses supports listing, viewing, creating, editing, and deleting credentials. Administrators manage all records; instructors/researchers manage only their own at `/admin/lms-accesses`. Authorized users can view stored tokens and consumer secrets (blank edits preserve them), each user/LMS pair is unique, and deletion is blocked when student progress references the access. Saving credentials does not contact Canvas.

Learning Tools is available under **LMS Config → Learning Tools** (`/admin/learning-tools`). Administrators can list, search, view, create, edit, and delete tool configurations with required name, key, secret, and launch URL, matching the Rails fields. Credentials are visible to administrators; deletion removes the configuration without deleting book content.

In **OpenDSA Books → Book Instances**, use **Upload Books** to import a JSON configuration as a template, or **Update Configuration** to apply a file to an existing book. Confirm the selected file before saving. Updates retain omitted content and require recompilation; neither action compiles or contacts Canvas.

Book Instances also supports administrator metadata edits for title, description, owner, offering, template status, and Complete/Exercises type. A book linked to an offering cannot be a template. Metadata edits do not compile or synchronize Canvas.

Administrators can delete a Book Instance from its list, detail, or edit page after reviewing related-record counts and typing its ID. This permanently removes the book hierarchy and associated progress, attempts, interactions, extensions, and time tracking in one transaction. Shared definitions, other books, the offering, compiled files, and Canvas content are retained. Deletion is blocked while the book is compiling/generating or if exercise instances are shared with another context.

Course Offerings have the same administrator confirmation flow. Deletion removes their books, enrollments, offering exercises, course-specific module versions/sections/exercises, LTI launches, and related history atomically. Parent courses, terms, users, LMS configuration, shared content definitions, Canvas content, and compiled files remain. Active book compilation/generation and external shared references block deletion.



See the [OpenDSA Book Configuration GUI documentation](https://opendsa.readthedocs.io/en/latest/Configuration.html#book-configuration-gui) for interface guidance. The first-draft **Create Book** builder at `/books/new` loads your saved books or a JSON file, edits title/description/language, code-language priority, global exercise/tool defaults, TOC depth, and build/display options, and supports chapter/module drag-and-drop, saving a new template, and JSON download. Modules expand into sections and exercise types; included sections can be hidden and scoring can override or inherit global defaults. Resetting scoring removes its overrides, while other settings are retained. Save/reload preserves that inheritance in the existing book-options JSON; older books without authoring metadata retain their explicit stored settings. The reference picker reads authored top-level OpenDSA config files; temporary/generated files are excluded. Loading a saved book enables an ownership-checked Update action using the existing additive import behavior (omitted content remains); Save New Configuration always creates a separate book. Proficiency exercises also expose JSAV feedback, fix mode, and hide-code overrides. Module choices come from the OpenDSA RST catalog, so this feature requires the updated content-service image as well as backend/web images. Locally, `docker compose up -d --no-deps opendsa` mounts the catalog and compiler integration. The `book_compile.py` wrapper honors TOC depth (including the older Rails object format) without modifying upstream compiler files; absent values retain depth 3.
