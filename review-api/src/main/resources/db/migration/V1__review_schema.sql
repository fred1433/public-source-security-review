-- Public data: vendors, their pages, page versions and the recorded proposals.
CREATE TABLE vendors (
  id         VARCHAR(40)  PRIMARY KEY,
  name       VARCHAR(120) NOT NULL,
  simulated  BOOLEAN      NOT NULL
);

CREATE TABLE questions (
  id          VARCHAR(40)  PRIMARY KEY,
  text        VARCHAR(400) NOT NULL,
  sort_order  INT          NOT NULL
);

CREATE TABLE sources (
  id         VARCHAR(40)  PRIMARY KEY,
  vendor_id  VARCHAR(40)  NOT NULL,
  url        VARCHAR(500) NOT NULL,
  title      VARCHAR(300) NOT NULL,
  service    VARCHAR(200) NOT NULL,
  simulated  BOOLEAN      NOT NULL,
  CONSTRAINT fk_sources_vendor FOREIGN KEY (vendor_id) REFERENCES vendors (id)
);

-- Versions the ingestion service may load for a source (fictional vendor only).
CREATE TABLE source_version_options (
  source_id    VARCHAR(40)  NOT NULL,
  label        VARCHAR(20)  NOT NULL,
  change_note  VARCHAR(300) NOT NULL,
  PRIMARY KEY (source_id, label),
  CONSTRAINT fk_options_source FOREIGN KEY (source_id) REFERENCES sources (id)
);

CREATE TABLE source_versions (
  id             BIGINT AUTO_INCREMENT PRIMARY KEY,
  source_id      VARCHAR(40)  NOT NULL,
  label          VARCHAR(20)  NOT NULL,
  change_note    VARCHAR(300) NOT NULL,
  captured_at    DATETIME(3)  NULL,
  page_hash      CHAR(64)     NOT NULL,
  document_date  VARCHAR(120) NULL,
  loaded_at      DATETIME(3)  NOT NULL,
  CONSTRAINT uq_source_label UNIQUE (source_id, label),
  CONSTRAINT fk_versions_source FOREIGN KEY (source_id) REFERENCES sources (id)
);

CREATE TABLE proposals (
  id           VARCHAR(40)  PRIMARY KEY,
  vendor_id    VARCHAR(40)  NOT NULL,
  question_id  VARCHAR(40)  NOT NULL,
  status       VARCHAR(20)  NOT NULL,
  answer       VARCHAR(3)   NULL,
  note         VARCHAR(300) NOT NULL,
  imported_at  DATETIME(3)  NOT NULL,
  CONSTRAINT uq_vendor_question UNIQUE (vendor_id, question_id),
  CONSTRAINT fk_proposals_vendor FOREIGN KEY (vendor_id) REFERENCES vendors (id),
  CONSTRAINT fk_proposals_question FOREIGN KEY (question_id) REFERENCES questions (id),
  CONSTRAINT ck_status CHECK (status IN ('found', 'scope_unclear', 'not_found', 'conflicting'))
);

-- A proposal quotes one or more sentences; each is pinned to the version it was made on.
CREATE TABLE citations (
  proposal_id        VARCHAR(40) NOT NULL,
  citation_index     INT         NOT NULL,
  source_id          VARCHAR(40) NOT NULL,
  source_version_id  BIGINT      NOT NULL,
  excerpt            TEXT        NOT NULL,
  context_hash       CHAR(64)    NOT NULL,
  PRIMARY KEY (proposal_id, citation_index),
  CONSTRAINT fk_citations_proposal FOREIGN KEY (proposal_id) REFERENCES proposals (id),
  CONSTRAINT fk_citations_version FOREIGN KEY (source_version_id) REFERENCES source_versions (id)
);

CREATE TABLE citation_scope_terms (
  proposal_id     VARCHAR(40)  NOT NULL,
  citation_index  INT          NOT NULL,
  position        INT          NOT NULL,
  term            VARCHAR(300) NOT NULL,
  PRIMARY KEY (proposal_id, citation_index, position),
  CONSTRAINT fk_terms_citation FOREIGN KEY (proposal_id, citation_index) REFERENCES citations (proposal_id, citation_index)
);

-- What the ingestion service found for each cited sentence in each loaded version.
CREATE TABLE passage_checks (
  source_version_id  BIGINT      NOT NULL,
  proposal_id        VARCHAR(40) NOT NULL,
  citation_index     INT         NOT NULL,
  excerpt_found      BOOLEAN     NOT NULL,
  context_hash       CHAR(64)    NULL,
  context_text       TEXT        NULL,
  before_text        TEXT        NULL,
  after_text         TEXT        NULL,
  PRIMARY KEY (source_version_id, proposal_id, citation_index),
  CONSTRAINT fk_checks_version FOREIGN KEY (source_version_id) REFERENCES source_versions (id)
);

-- Tenant data: who reviews, and what they decided.
CREATE TABLE tenants (
  id    VARCHAR(40)  PRIMARY KEY,
  name  VARCHAR(120) NOT NULL
);

CREATE TABLE users (
  id            VARCHAR(40)  PRIMARY KEY,
  tenant_id     VARCHAR(40)  NOT NULL,
  display_name  VARCHAR(120) NOT NULL,
  token_sha256  CHAR(64)     NOT NULL,
  CONSTRAINT uq_users_token UNIQUE (token_sha256),
  CONSTRAINT fk_users_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id)
);

-- Decisions are never updated or deleted by the application: history is the table.
CREATE TABLE decisions (
  id               BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id        VARCHAR(40)   NOT NULL,
  proposal_id      VARCHAR(40)   NOT NULL,
  action           VARCHAR(10)   NOT NULL,
  answer_text      VARCHAR(2000) NULL,
  author_id        VARCHAR(40)   NOT NULL,
  created_at       DATETIME(3)   NOT NULL,
  idempotency_key  VARCHAR(80)   NOT NULL,
  answer_version   INT           NOT NULL,
  CONSTRAINT uq_decision_idempotency UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT fk_decisions_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id),
  CONSTRAINT fk_decisions_proposal FOREIGN KEY (proposal_id) REFERENCES proposals (id),
  CONSTRAINT fk_decisions_author FOREIGN KEY (author_id) REFERENCES users (id),
  CONSTRAINT ck_action CHECK (action IN ('ACCEPT', 'CORRECT'))
);

-- The passages a decision stood on, so a later page version can be compared with them.
CREATE TABLE decision_basis (
  decision_id        BIGINT   NOT NULL,
  citation_index     INT      NOT NULL,
  source_version_id  BIGINT   NOT NULL,
  context_hash       CHAR(64) NOT NULL,
  PRIMARY KEY (decision_id, citation_index),
  CONSTRAINT fk_basis_decision FOREIGN KEY (decision_id) REFERENCES decisions (id)
);

-- Current state per tenant. Evidence state and review state are separate on purpose.
CREATE TABLE answers (
  id                   BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id            VARCHAR(40) NOT NULL,
  proposal_id          VARCHAR(40) NOT NULL,
  evidence_state       VARCHAR(20) NOT NULL,
  review_state         VARCHAR(20) NOT NULL,
  current_decision_id  BIGINT      NULL,
  version              INT         NOT NULL DEFAULT 0,
  updated_at           DATETIME(3) NOT NULL,
  CONSTRAINT uq_answer UNIQUE (tenant_id, proposal_id),
  CONSTRAINT fk_answers_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id),
  CONSTRAINT fk_answers_proposal FOREIGN KEY (proposal_id) REFERENCES proposals (id),
  CONSTRAINT fk_answers_decision FOREIGN KEY (current_decision_id) REFERENCES decisions (id),
  CONSTRAINT ck_evidence_state CHECK (evidence_state IN ('CURRENT', 'OUTDATED', 'NONE')),
  CONSTRAINT ck_review_state CHECK (review_state IN ('NOT_REVIEWED', 'REVIEWED', 'NEEDS_RE_REVIEW'))
);
