CREATE TABLE gp_accounts (
 email TEXT PRIMARY KEY NOT NULL,
 user_id TEXT UNIQUE,
 label TEXT NOT NULL,
 names_json TEXT NOT NULL DEFAULT '[]',
 enabled INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE gp_data (
 user_id TEXT NOT NULL,
 bucket TEXT NOT NULL,
 value_json TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (user_id, bucket)
);
