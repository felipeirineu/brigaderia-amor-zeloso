ALTER TABLE orders ADD COLUMN partial_delivery TEXT CHECK(partial_delivery IS NULL OR json_valid(partial_delivery));
ALTER TABLE ready_stock ADD COLUMN made_on TEXT;
ALTER TABLE ready_events ADD COLUMN destination TEXT NOT NULL DEFAULT 'stock' CHECK(destination IN ('stock','sampling'));
ALTER TABLE ready_events ADD COLUMN sampling_cost_cents INTEGER CHECK(sampling_cost_cents>=0);
CREATE TABLE partial_deliveries (
 organization_id TEXT NOT NULL,
 id TEXT NOT NULL REFERENCES order_status_events(id),
 order_id TEXT NOT NULL,
 stock_event_id TEXT,
 data TEXT NOT NULL CHECK(json_valid(data)),
 loss_units INTEGER NOT NULL CHECK(loss_units>=0),
 sampling_units INTEGER NOT NULL CHECK(sampling_units>=0),
 sampling_cost_cents INTEGER CHECK(sampling_cost_cents>=0),
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,order_id) REFERENCES orders(organization_id,id),
 FOREIGN KEY(organization_id,stock_event_id) REFERENCES ready_events(organization_id,id)
);
CREATE INDEX partial_deliveries_orders ON partial_deliveries(organization_id,order_id);
CREATE UNIQUE INDEX partial_deliveries_stock_event ON partial_deliveries(organization_id,stock_event_id) WHERE stock_event_id IS NOT NULL;
