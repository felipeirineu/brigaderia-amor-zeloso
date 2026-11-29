CREATE TABLE ready_stock (
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 id TEXT NOT NULL,
 item TEXT NOT NULL CHECK(json_valid(item)),
 expires_on TEXT,
 quantity INTEGER NOT NULL CHECK(typeof(quantity)='integer' AND quantity BETWEEN 0 AND 1000000),
 version INTEGER NOT NULL DEFAULT 1,
 mutation_id TEXT NOT NULL,
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE ready_events (
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 id TEXT NOT NULL,
 user_id TEXT NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL CHECK(kind IN ('produce','schedule','repack','sale','loss','adjustment','reverse')),
 reason TEXT NOT NULL,
 changes TEXT NOT NULL CHECK(json_valid(changes)),
 physical_units INTEGER NOT NULL CHECK(physical_units>=0),
 plan TEXT CHECK(plan IS NULL OR json_valid(plan)),
 due_on TEXT,
 reversal_of TEXT,
 fulfills TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 mutation_id TEXT NOT NULL,
 PRIMARY KEY(organization_id,id),
 UNIQUE(organization_id,reversal_of),
 FOREIGN KEY(organization_id,reversal_of) REFERENCES ready_events(organization_id,id),
 FOREIGN KEY(organization_id,fulfills) REFERENCES ready_events(organization_id,id),
 CHECK((kind='schedule')=(plan IS NOT NULL AND due_on IS NOT NULL)),
 CHECK((kind='reverse')=(reversal_of IS NOT NULL))
);
CREATE INDEX ready_events_created ON ready_events(organization_id,created_at);
CREATE INDEX ready_events_schedule ON ready_events(organization_id,due_on) WHERE kind='schedule';
CREATE INDEX ready_events_fulfill ON ready_events(organization_id,fulfills);
CREATE TABLE ready_sales (
 organization_id TEXT NOT NULL,
 id TEXT NOT NULL,
 channel TEXT NOT NULL DEFAULT 'ifood' CHECK(channel='ifood'),
 external_number TEXT NOT NULL DEFAULT '',
 gross_cents INTEGER NOT NULL CHECK(gross_cents>0),
 divisor_bps INTEGER NOT NULL CHECK(divisor_bps BETWEEN 100 AND 10000),
 commission_cents INTEGER NOT NULL CHECK(commission_cents BETWEEN 0 AND gross_cents),
 cost_cents INTEGER CHECK(cost_cents>=0),
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,id) REFERENCES ready_events(organization_id,id)
);
