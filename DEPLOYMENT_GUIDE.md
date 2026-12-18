# Premier Samgyupsal System — Deployment Guide

## Important compatibility note

The uploaded project is currently a PHP + MySQL application, not a PostgreSQL application:

- `db.php` creates a `mysql:` PDO connection.
- `state.php` calls MySQL stored procedures (`sp_get_inventory_state` and `sp_save_inventory_state`).
- `Dockerfile` installs `pdo_mysql`.
- `normalization/database.sql` originally used MySQL-only syntax.
- `app.js` sends a single JSON state snapshot to `api/state.php`, but the ZIP contains `state.php` at the project root and no `api/` directory.

The supplied replacement `normalization/database.sql` is a normalized PostgreSQL relational schema. It is **not a drop-in replacement** for the current backend. To run that schema on Railway, the PHP backend must also be migrated to PDO_PGSQL and rewritten to read/write the normalized tables (or a compatible API layer must be added). Merely importing the SQL file will not make the current PHP app connect.

InfinityFree free hosting provides MySQL, not a PostgreSQL server. Its MySQL server is only reachable from PHP code running inside the InfinityFree hosting account. Therefore, one identical PostgreSQL database cannot be used by both Railway and InfinityFree. Choose one of these deployment paths:

- **PostgreSQL path:** migrate the PHP backend to PostgreSQL and deploy the app + PostgreSQL on Railway.
- **InfinityFree path:** keep/adapt the app for MySQL and import a MySQL-compatible schema into InfinityFree. Do not import the PostgreSQL `normalization/database.sql` there.

## A. Push the project to GitHub

1. Extract `premiersamgyupsalsystem-main (1).zip` to a normal folder on your computer.
2. Open the folder in Visual Studio Code.
3. Before uploading, remove credentials and local-only files. Add a `.gitignore` file:

   ```gitignore
   .env
   .env.*
   !.env.example
   vendor/
   node_modules/
   .DS_Store
   *.log
   ```

4. Do not commit real database passwords, API keys, or production credentials. The project currently contains demo login credentials in `app.js`; replace them and move authentication to server-side password hashing before public production use.
5. On GitHub, create a new empty repository. Do not initialize it with a README if you plan to push the existing project folder as-is.
6. Open a terminal in the extracted project folder and run:

   ```bash
   git init
   git add .
   git commit -m "Initial Premier Samgyupsal System commit"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/YOUR-REPOSITORY.git
   git push -u origin main
   ```

7. Replace the URL with your own GitHub repository URL. Refresh GitHub and confirm that the project files appear.

If Git says `remote origin already exists`, use `git remote set-url origin YOUR-REPOSITORY-URL` instead of adding the remote again.

## B. Railway deployment — PostgreSQL route

### 1. Create the PostgreSQL database

1. Sign in to Railway.
2. Create a new project.
3. Choose **New → Database → PostgreSQL**.
4. Wait until the PostgreSQL service is running.
5. Open the PostgreSQL service's **Variables** tab. Railway provides connection variables, including `DATABASE_URL`.

### 2. Import the PostgreSQL schema

1. Open the PostgreSQL service's **Connect** area and copy its connection details.
2. Connect with a PostgreSQL client such as `psql`, pgAdmin, or another PostgreSQL GUI.
3. Select the database Railway created.
4. Execute the replacement `normalization/database.sql`.
5. Confirm that the tables exist: `categories`, `suppliers`, `users`, `inventory_items`, `stock_transactions`, `app_settings`, `activity_logs`, `system_metadata`, and `inventory_audit`.

### 3. Deploy the PHP application

1. In the same Railway project, choose **New → GitHub Repo**.
2. Select the repository and the `main` branch.
3. Railway detects the root `Dockerfile`.
4. The current Dockerfile installs `pdo_mysql`; for PostgreSQL, change it to install `pdo_pgsql` (and the required PostgreSQL development library) before deploying.
5. Update `db.php` to use a `pgsql:` PDO DSN and parse Railway's PostgreSQL `DATABASE_URL`. The current `db.php` explicitly rejects PostgreSQL URLs.
6. Rewrite `state.php` and the persistence layer to use the normalized PostgreSQL tables. The existing stored procedure calls are MySQL-specific and cannot work with the new schema as written.
7. Fix the frontend API path: either move the endpoint to `api/state.php` or change `app.js` to request the actual deployed path.
8. In the PHP service's **Variables** tab, add a reference variable for `DATABASE_URL` pointing to the PostgreSQL service's `DATABASE_URL`.
9. Deploy and inspect the build/runtime logs.
10. Open **Settings → Networking → Generate Domain** and visit the generated Railway URL.

Railway redeploys the linked service when new commits are pushed to the connected branch.

### 4. Verify the application

- Landing page loads over HTTPS.
- Login is performed by a server-side endpoint; passwords are hashed and verified on the server.
- Inventory records load from PostgreSQL.
- Add/edit/delete inventory operations persist after refresh.
- Stock-in, stock-out, and spoilage create transaction records.
- Quantity never becomes negative.
- The expiry warning setting persists.
- A second browser/device sees updates from the shared database.

Do not treat a successful Railway deployment as proof that the database integration works; test the operations above.

## C. InfinityFree deployment — MySQL route

This is a separate MySQL deployment. The PostgreSQL `normalization/database.sql` file cannot be imported into InfinityFree.

1. Sign in to your InfinityFree account and open the hosting Control Panel.
2. Open **MySQL Databases** and create a database.
3. Record the exact database name, username, hostname, and password shown by the control panel. Do not use `localhost`; InfinityFree assigns a hostname such as `sqlXXX.infinityfree.com`.
4. Open the database's phpMyAdmin link.
5. Select the new database and import a **MySQL-compatible** schema. The original uploaded `normalization/database.sql` is MySQL-flavoured, but it stores the whole app state in a JSON payload and is not the normalized PostgreSQL schema supplied here. If using the original MySQL backend, import the MySQL version of its schema and keep the PHP backend consistent with it.
6. Upload the PHP, HTML, CSS, and JavaScript website files into the account's `htdocs` directory using the InfinityFree File Manager or FTP.
7. Make sure the site's entry page (`index.html` or `index.php`) is directly inside `htdocs`, not nested inside an extra project folder.
8. Update the MySQL connection configuration in `db.php` with the exact InfinityFree database hostname, database name, username, and hosting-account database password. Do not put these credentials in a public GitHub repository.
9. Ensure the API URL points to a real PHP file in the uploaded directory. The current `app.js` requests `api/state.php`, so create that directory/file or correct the URL.
10. Visit the website URL and test login, inventory loading, stock movements, and persistence.

InfinityFree free-hosting MySQL databases are not remotely accessible from Railway or a developer computer; the PHP code must run within the InfinityFree hosting account to connect to that database.

## D. Which platform should host the live system?

- If PostgreSQL is a strict project requirement, use Railway for both the PHP application and PostgreSQL database. InfinityFree cannot host that PostgreSQL database.
- If keeping the existing PHP/MySQL code with the least backend change is the priority, use a MySQL database and a compatible PHP host. Railway also offers a MySQL template; InfinityFree uses its own internal MySQL hosting.
- Do not configure Railway's PHP app to connect to an InfinityFree database: remote database access is not available on InfinityFree free hosting.

## E. Important fixes before public launch

1. **Authentication:** the current frontend contains demo usernames/passwords and compares passwords in browser JavaScript. This is not secure for a public system. Move login to PHP and store password hashes.
2. **API route:** `app.js` fetches `api/state.php`, but the uploaded ZIP has `state.php` at its root.
3. **Database adapter:** current PHP is MySQL-specific. PostgreSQL requires a PostgreSQL PDO driver, a PostgreSQL DSN, and PostgreSQL-compatible query logic.
4. **Normalized persistence:** current frontend submits a whole JSON state. A normalized schema needs a backend layer that maps the incoming `items`, `transactions`, `users`, `settings`, and `activity` arrays to their respective tables and reconstructs the same JSON response shape.
5. **Concurrency:** the current polling/snapshot approach can overwrite another user's changes. For multi-user inventory, use database transactions and row-level stock updates rather than blindly replacing the entire state snapshot.
6. **Seed data:** the frontend currently creates sample items and demo users in `app.js`. Production seed data should be inserted intentionally and demo credentials removed.

## References

- Railway PostgreSQL: https://docs.railway.com/databases/postgresql
- Railway Dockerfiles: https://docs.railway.com/builds/dockerfiles
- Railway services / GitHub deployment: https://docs.railway.com/services
- GitHub pushing commits: https://docs.github.com/en/get-started/using-git/pushing-commits-to-a-remote-repository
- InfinityFree MySQL setup and connection notes: https://forum.infinityfree.com/t/how-to-migrate-your-website-to-infinityfree/49315/
- InfinityFree MySQL connection restrictions: https://forum.infinityfree.com/t/common-mysql-connection-errors/49338
