CREATE TABLE rooms (
  code TEXT PRIMARY KEY,
  host TEXT NOT NULL,
  phase TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  match TEXT,
  touched INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE players (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  name TEXT NOT NULL,
  seat INTEGER NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  seen INTEGER NOT NULL,
  moved INTEGER NOT NULL,
  epoch INTEGER NOT NULL DEFAULT 0,
  jump TEXT,
  UNIQUE (code, seat)
);
--> statement-breakpoint
CREATE TRIGGER players_join AFTER INSERT ON players BEGIN
  UPDATE rooms SET revision = revision + 1 WHERE code = NEW.code AND phase = 'lobby';
END;
--> statement-breakpoint
CREATE TRIGGER players_leave AFTER DELETE ON players BEGIN
  UPDATE rooms SET revision = revision + 1 WHERE code = OLD.code AND phase = 'lobby';
END;
