-- SQLite schema for the ECM Platform.
-- Apply to a new database or to create missing tables and indexes.

BEGIN;

CREATE TABLE IF NOT EXISTS analysis_run (
    id INTEGER NOT NULL,
    ecr_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    snapshot_id VARCHAR(64) NOT NULL,
    snapshot JSON NOT NULL,
    result JSON NOT NULL,
    seed INTEGER NOT NULL,
    horizon_weeks INTEGER NOT NULL,
    as_of VARCHAR(10) NOT NULL,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    UNIQUE (ecr_id, revision, snapshot_id, seed, horizon_weeks, as_of)
);

CREATE INDEX IF NOT EXISTS ix_analysis_run_ecr_id ON analysis_run (ecr_id);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER NOT NULL,
    actor VARCHAR(255) NOT NULL,
    action VARCHAR(100) NOT NULL,
    target VARCHAR(255) NOT NULL,
    details JSON NOT NULL,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS auth_login_throttles (
    id VARCHAR(64) NOT NULL,
    window BIGINT NOT NULL,
    attempts INTEGER NOT NULL,
    PRIMARY KEY (id, window)
);

CREATE TABLE IF NOT EXISTS auth_users (
    email VARCHAR(254) NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(32) NOT NULL,
    is_active BOOLEAN NOT NULL,
    PRIMARY KEY (email)
);

CREATE INDEX IF NOT EXISTS ix_auth_users_role ON auth_users (role);

CREATE TABLE IF NOT EXISTS bom_item (
    "key" VARCHAR(64) NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    uploaded_at DATETIME NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS constraint_rule (
    "key" VARCHAR(64) NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    uploaded_at DATETIME NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS decision (
    id INTEGER NOT NULL,
    ecr_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    decision VARCHAR(32) NOT NULL,
    reason TEXT NOT NULL,
    planner VARCHAR(255) NOT NULL,
    analysis_run_id INTEGER,
    selected_scenario VARCHAR(2),
    brief TEXT,
    brief_verified BOOLEAN,
    brief_source VARCHAR(32),
    created_at DATETIME NOT NULL,
    PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS ix_decision_ecr_id ON decision (ecr_id);

CREATE TABLE IF NOT EXISTS planned_build (
    "key" VARCHAR(64) PRIMARY KEY NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    uploaded_at DATETIME NOT NULL,
    data JSON NOT NULL
);

CREATE TABLE IF NOT EXISTS demand_period (
    "key" VARCHAR(64) NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    uploaded_at DATETIME NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS ecr (
    id INTEGER NOT NULL,
    requester_subject VARCHAR(255) NOT NULL,
    status VARCHAR(32) NOT NULL,
    current_owner VARCHAR(16) NOT NULL,
    fields JSON NOT NULL,
    revision INTEGER NOT NULL,
    version INTEGER NOT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS ix_ecr_requester_subject ON ecr (requester_subject);

CREATE TABLE IF NOT EXISTS inventory_balance (
    "key" VARCHAR(64) NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    uploaded_at DATETIME NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS material_price (
    "key" VARCHAR(64) NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    uploaded_at DATETIME NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS planner_comment (
    id INTEGER NOT NULL,
    ecr_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    planner VARCHAR(255) NOT NULL,
    comment TEXT NOT NULL,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS ix_planner_comment_ecr_id ON planner_comment (ecr_id);

CREATE TABLE IF NOT EXISTS po_schedule_line (
    "key" VARCHAR(64) NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    uploaded_at DATETIME NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS purchase_order (
    "key" VARCHAR(64) NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    uploaded_at DATETIME NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS resource_report (
    ecr_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    status VARCHAR(12) NOT NULL,
    updated_by VARCHAR(255) NOT NULL,
    updated_at DATETIME NOT NULL,
    ready_for_analysis BOOLEAN NOT NULL,
    data JSON NOT NULL,
    version INTEGER NOT NULL,
    PRIMARY KEY (ecr_id, revision)
);

CREATE TABLE IF NOT EXISTS supplier (
    "key" VARCHAR(64) NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    uploaded_at DATETIME NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS supplier_restriction (
    "key" VARCHAR(64) NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    uploaded_at DATETIME NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER NOT NULL,
    name VARCHAR NOT NULL,
    code VARCHAR NOT NULL,
    contact_email VARCHAR,
    reliability_score FLOAT,
    region VARCHAR,
    PRIMARY KEY (id),
    UNIQUE (name),
    UNIQUE (code)
);

CREATE INDEX IF NOT EXISTS ix_suppliers_id ON suppliers (id);

CREATE TABLE IF NOT EXISTS "conflict" (
    id INTEGER NOT NULL,
    run_id INTEGER NOT NULL,
    rule_id VARCHAR(40) NOT NULL,
    severity VARCHAR(12) NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(run_id) REFERENCES analysis_run (id)
);

CREATE INDEX IF NOT EXISTS ix_conflict_run_id ON "conflict" (run_id);

CREATE TABLE IF NOT EXISTS decision_condition (
    id INTEGER NOT NULL,
    decision_id INTEGER NOT NULL,
    condition TEXT NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(decision_id) REFERENCES decision (id)
);

CREATE INDEX IF NOT EXISTS ix_decision_condition_decision_id ON decision_condition (decision_id);

CREATE TABLE IF NOT EXISTS ecr_feedback (
    id INTEGER NOT NULL,
    ecr_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    actor VARCHAR(255) NOT NULL,
    previous_status VARCHAR(32) NOT NULL,
    status VARCHAR(32) NOT NULL,
    comment TEXT,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(ecr_id) REFERENCES ecr (id)
);

CREATE INDEX IF NOT EXISTS ix_ecr_feedback_ecr_id ON ecr_feedback (ecr_id);

CREATE TABLE IF NOT EXISTS ecr_revision (
    id INTEGER NOT NULL,
    ecr_id INTEGER NOT NULL,
    number INTEGER NOT NULL,
    fields JSON NOT NULL,
    submitted_by VARCHAR(255) NOT NULL,
    submitted_at DATETIME NOT NULL,
    impact_summary JSON,
    planner_decision JSON,
    PRIMARY KEY (id),
    UNIQUE (ecr_id, number),
    FOREIGN KEY(ecr_id) REFERENCES ecr (id)
);

CREATE INDEX IF NOT EXISTS ix_ecr_revision_ecr_id ON ecr_revision (ecr_id);

CREATE TABLE IF NOT EXISTS resource_review_start (
    ecr_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    started_by VARCHAR(255) NOT NULL,
    started_at DATETIME NOT NULL,
    PRIMARY KEY (ecr_id, revision),
    FOREIGN KEY(ecr_id, revision) REFERENCES ecr_revision (ecr_id, number)
);

CREATE TABLE IF NOT EXISTS parts (
    id INTEGER NOT NULL,
    part_number VARCHAR NOT NULL,
    name VARCHAR NOT NULL,
    category VARCHAR,
    unit_cost FLOAT,
    supplier_id INTEGER,
    is_active BOOLEAN,
    lead_time_days_default INTEGER,
    PRIMARY KEY (id),
    FOREIGN KEY(supplier_id) REFERENCES suppliers (id)
);

CREATE INDEX IF NOT EXISTS ix_parts_id ON parts (id);

CREATE UNIQUE INDEX IF NOT EXISTS ix_parts_part_number ON parts (part_number);

CREATE TABLE IF NOT EXISTS scenario (
    id INTEGER NOT NULL,
    run_id INTEGER NOT NULL,
    code VARCHAR(2) NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY (id),
    UNIQUE (run_id, code),
    FOREIGN KEY(run_id) REFERENCES analysis_run (id)
);

CREATE INDEX IF NOT EXISTS ix_scenario_run_id ON scenario (run_id);

CREATE TABLE IF NOT EXISTS bom_items (
    id INTEGER NOT NULL,
    parent_part_id INTEGER NOT NULL,
    component_part_id INTEGER NOT NULL,
    quantity FLOAT NOT NULL,
    level INTEGER,
    PRIMARY KEY (id),
    FOREIGN KEY(parent_part_id) REFERENCES parts (id),
    FOREIGN KEY(component_part_id) REFERENCES parts (id)
);

CREATE INDEX IF NOT EXISTS ix_bom_items_id ON bom_items (id);

CREATE TABLE IF NOT EXISTS demand_history (
    id INTEGER NOT NULL,
    part_id INTEGER NOT NULL,
    week_start DATE NOT NULL,
    demand_qty FLOAT NOT NULL,
    source VARCHAR,
    PRIMARY KEY (id),
    FOREIGN KEY(part_id) REFERENCES parts (id)
);

CREATE INDEX IF NOT EXISTS ix_demand_history_id ON demand_history (id);

CREATE TABLE IF NOT EXISTS department_constraints (
    id INTEGER NOT NULL,
    department VARCHAR NOT NULL,
    name VARCHAR NOT NULL,
    constraint_type VARCHAR NOT NULL,
    value VARCHAR NOT NULL,
    part_id INTEGER,
    notes TEXT,
    PRIMARY KEY (id),
    FOREIGN KEY(part_id) REFERENCES parts (id)
);

CREATE INDEX IF NOT EXISTS ix_department_constraints_id ON department_constraints (id);

CREATE TABLE IF NOT EXISTS engineering_change_requests (
    id INTEGER NOT NULL,
    ecr_number VARCHAR NOT NULL,
    title VARCHAR NOT NULL,
    description TEXT,
    old_part_id INTEGER,
    new_part_id INTEGER,
    effective_date DATE,
    reason TEXT,
    status VARCHAR,
    requested_by VARCHAR,
    created_at DATETIME,
    extracted_data JSON,
    PRIMARY KEY (id),
    UNIQUE (ecr_number),
    FOREIGN KEY(old_part_id) REFERENCES parts (id),
    FOREIGN KEY(new_part_id) REFERENCES parts (id)
);

CREATE INDEX IF NOT EXISTS ix_engineering_change_requests_id ON engineering_change_requests (id);

CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER NOT NULL,
    part_id INTEGER NOT NULL,
    on_hand FLOAT,
    reserved FLOAT,
    safety_stock FLOAT,
    in_transit FLOAT,
    location VARCHAR,
    PRIMARY KEY (id),
    UNIQUE (part_id),
    FOREIGN KEY(part_id) REFERENCES parts (id)
);

CREATE INDEX IF NOT EXISTS ix_inventory_id ON inventory (id);

CREATE TABLE IF NOT EXISTS purchase_orders (
    id INTEGER NOT NULL,
    po_number VARCHAR NOT NULL,
    part_id INTEGER NOT NULL,
    supplier_id INTEGER NOT NULL,
    quantity FLOAT NOT NULL,
    quantity_received FLOAT,
    order_date DATE NOT NULL,
    expected_date DATE NOT NULL,
    status VARCHAR,
    unit_cost FLOAT,
    PRIMARY KEY (id),
    UNIQUE (po_number),
    FOREIGN KEY(part_id) REFERENCES parts (id),
    FOREIGN KEY(supplier_id) REFERENCES suppliers (id)
);

CREATE INDEX IF NOT EXISTS ix_purchase_orders_id ON purchase_orders (id);

CREATE TABLE IF NOT EXISTS supplier_lead_times (
    id INTEGER NOT NULL,
    supplier_id INTEGER NOT NULL,
    part_id INTEGER,
    reported_date DATE NOT NULL,
    lead_time_days INTEGER NOT NULL,
    on_time BOOLEAN,
    PRIMARY KEY (id),
    FOREIGN KEY(supplier_id) REFERENCES suppliers (id),
    FOREIGN KEY(part_id) REFERENCES parts (id)
);

CREATE INDEX IF NOT EXISTS ix_supplier_lead_times_id ON supplier_lead_times (id);

CREATE TABLE IF NOT EXISTS decision_records (
    id INTEGER NOT NULL,
    ecr_id INTEGER NOT NULL,
    recommended_scenario VARCHAR,
    selected_scenario VARCHAR,
    decision VARCHAR NOT NULL,
    reason TEXT,
    decided_by VARCHAR,
    decided_at DATETIME,
    scenario_payload JSON,
    impact_payload JSON,
    forecast_payload JSON,
    brief_text TEXT,
    PRIMARY KEY (id),
    FOREIGN KEY(ecr_id) REFERENCES engineering_change_requests (id)
);

CREATE INDEX IF NOT EXISTS ix_decision_records_id ON decision_records (id);

CREATE TABLE IF NOT EXISTS outcome_records (
    id INTEGER NOT NULL,
    decision_id INTEGER NOT NULL,
    actual_shortage_qty FLOAT,
    actual_cost FLOAT,
    actual_implementation_date DATE,
    prediction_error JSON,
    notes TEXT,
    recorded_at DATETIME,
    PRIMARY KEY (id),
    FOREIGN KEY(decision_id) REFERENCES decision_records (id)
);

CREATE INDEX IF NOT EXISTS ix_outcome_records_id ON outcome_records (id);

COMMIT;
