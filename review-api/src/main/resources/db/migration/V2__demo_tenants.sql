-- Two fictional tenants with one analyst each. Tokens are demo values, stored hashed.
INSERT INTO tenants (id, name) VALUES ('tenant-a', 'Tenant A (fictional)'), ('tenant-b', 'Tenant B (fictional)');
INSERT INTO users (id, tenant_id, display_name, token_sha256) VALUES
  ('analyst-a', 'tenant-a', 'Analyst A', SHA2('demo-analyst-a', 256)),
  ('analyst-b', 'tenant-b', 'Analyst B', SHA2('demo-analyst-b', 256));
