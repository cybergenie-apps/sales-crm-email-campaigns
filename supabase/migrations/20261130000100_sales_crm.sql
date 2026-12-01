create schema crm;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'sales_crm_access') then
    create role sales_crm_access nologin;
  end if;
end $$;
grant usage on schema crm to sales_crm_access;
revoke all on schema crm from public, anon, authenticated, service_role;

create table crm.settings (
  singleton boolean primary key default true check (singleton),
  name text not null,
  mailing_address text not null default '',
  timezone text not null default 'America/Los_Angeles',
  window_start integer not null default 540 check (window_start between 0 and 1439),
  window_end integer not null default 1020 check (window_end between 1 and 1440),
  sending_days smallint[] not null default array[1,2,3,4,5]::smallint[],
  check (window_start < window_end),
  check (cardinality(sending_days) > 0 and sending_days <@ array[1,2,3,4,5,6,7]::smallint[])
);
insert into crm.settings (name) values ('Your business');

create table crm.members (
  id uuid primary key references auth.users on delete cascade,
  name text not null,
  role text not null check (role in ('owner','manager','staff')),
  active boolean not null default true
);
create unique index one_owner on crm.members (role) where role = 'owner';

create table crm.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  website text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table crm.contacts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null unique check (email = lower(trim(email))),
  phone text not null default '',
  company_id uuid references crm.companies on delete set null,
  status text not null default 'lead' check (status in ('lead','active','customer','archived')),
  tags text[] not null default '{}',
  opted_in boolean not null default false,
  created_at timestamptz not null default now()
);

create table crm.consent_history (
  id bigint generated always as identity primary key,
  contact_id uuid not null references crm.contacts,
  email text not null,
  opted_in boolean not null,
  source text not null,
  effective_at timestamptz not null,
  actor_id uuid references crm.members on delete set null,
  recorded_at timestamptz not null default now()
);

create table crm.inquiries (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references crm.contacts,
  message text not null,
  source text not null default 'Website inquiry',
  created_at timestamptz not null default now()
);

create table crm.stages (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  position integer not null,
  outcome text not null default 'open' check (outcome in ('open','won','lost'))
);
create unique index unique_stage_name on crm.stages (lower(name));
insert into crm.stages (name, position, outcome) values
  ('New inquiry',10,'open'), ('Qualified',20,'open'), ('Proposal',30,'open'),
  ('Won',40,'won'), ('Lost',50,'lost');

create table crm.deals (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references crm.contacts,
  stage_id uuid not null references crm.stages,
  title text not null,
  amount_cents bigint not null default 0 check (amount_cents >= 0 and amount_cents <= 1000000000000),
  owner_id uuid references crm.members on delete set null,
  close_on date,
  notes text not null default '',
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table crm.tasks (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references crm.contacts,
  deal_id uuid references crm.deals on delete set null,
  title text not null,
  owner_id uuid references crm.members on delete set null,
  due_on date,
  done_at timestamptz,
  created_at timestamptz not null default now()
);

create table crm.activity (
  id bigint generated always as identity primary key,
  contact_id uuid not null references crm.contacts,
  actor_id uuid references crm.members on delete set null,
  kind text not null,
  title text not null,
  detail text not null default '',
  created_at timestamptz not null default now()
);
create index activity_by_contact on crm.activity (contact_id, created_at desc);

create table crm.segments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  filter jsonb not null
);

create table crm.templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  subject text not null,
  html text not null,
  created_at timestamptz not null default now()
);

create table crm.template_versions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references crm.templates,
  revision integer not null check (revision > 0),
  subject text not null,
  html text not null,
  unique (template_id, revision)
);

create table crm.journeys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  draft jsonb not null,
  status text not null default 'draft' check (status in ('draft','active','paused')),
  current_version_id uuid,
  activated_at timestamptz,
  created_at timestamptz not null default now()
);

create table crm.journey_versions (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references crm.journeys,
  revision integer not null check (revision > 0),
  graph jsonb not null,
  created_at timestamptz not null default now(),
  unique (journey_id, revision)
);
alter table crm.journeys add foreign key (current_version_id) references crm.journey_versions;

create table crm.events (
  id bigint generated always as identity primary key,
  contact_id uuid not null references crm.contacts,
  kind text not null,
  detail jsonb not null,
  happened_at timestamptz not null default clock_timestamp(),
  processed_at timestamptz
);
create index events_contact_wait on crm.events (contact_id,kind,happened_at,id);
create index events_remaining on crm.events (id) where processed_at is null;

create table crm.enrollments (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references crm.journeys,
  version_id uuid not null references crm.journey_versions,
  contact_id uuid not null references crm.contacts,
  event_id bigint references crm.events,
  node_id text not null,
  status text not null default 'active' check (status in ('active','finished','stopped')),
  reason text,
  due_at timestamptz not null default now(),
  waiting_since timestamptz,
  created_at timestamptz not null default now(),
  unique (journey_id, event_id)
);
create unique index one_active_enrollment on crm.enrollments(journey_id, contact_id) where status = 'active';
create index enrollments_active on crm.enrollments(due_at) where status = 'active';

create table crm.broadcasts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  segment_id uuid not null references crm.segments,
  template_id uuid not null references crm.templates,
  status text not null default 'draft' check (status in ('draft','approved','cancelled')),
  version_id uuid references crm.template_versions,
  approved_at timestamptz,
  approved_by uuid references crm.members on delete set null,
  scheduled_at timestamptz,
  audience jsonb,
  created_at timestamptz not null default now()
);

create table crm.outbox (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('journey','broadcast','confirmation','reply','test')),
  contact_id uuid references crm.contacts,
  enrollment_id uuid references crm.enrollments,
  node_id text,
  broadcast_id uuid references crm.broadcasts,
  recipient text not null,
  payload jsonb not null,
  alias text unique,
  state text not null default 'queued' check (state in
    ('queued','sending','accepted','delivered','bounced','complained','suppressed','failed','cancelled','review','simulated')),
  note text,
  next_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  accepted_at timestamptz,
  claim_id uuid,
  claim_expires_at timestamptz,
  attempts integer not null default 0,
  provider_id text unique,
  message_id text,
  opened_at timestamptz,
  clicked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (enrollment_id, node_id),
  unique (broadcast_id, contact_id)
);
create index outbox_to_send on crm.outbox(next_at, created_at) where state in ('queued','sending');
create index outbox_by_contact on crm.outbox(contact_id, created_at desc);

create table crm.inbound (
  id uuid primary key default gen_random_uuid(),
  outbound_id uuid not null references crm.outbox,
  provider_id text not null unique,
  sender text not null,
  message_id text,
  references_header text,
  subject text not null default '',
  body text not null default '',
  state text not null default 'pending' check (state in ('pending','matched','automatic','review','ignored')),
  note text,
  received_at timestamptz not null default now(),
  replied_at timestamptz
);
create index inbound_holds on crm.inbound(outbound_id) where state in ('pending','review');

create table crm.provider_events (
  id text primary key,
  kind text not null,
  provider_id text not null,
  data jsonb not null,
  happened_at timestamptz not null,
  handled_at timestamptz
);
create index events_provider_pending on crm.provider_events(provider_id) where handled_at is null;

create table crm.suppression (
  email text primary key,
  reason text not null,
  created_at timestamptz not null default now()
);

create table crm.marketing_slots (
  day date not null,
  recipient text not null,
  message_id uuid not null references crm.outbox,
  primary key (day, recipient)
);

create table crm.intake_rate (
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null,
  primary key (bucket, window_start)
);

grant select, insert, update, delete on all tables in schema crm to sales_crm_access;
grant usage, select on all sequences in schema crm to sales_crm_access;

alter table crm.inquiries add column submission_id uuid unique;
alter table crm.inbound add column next_at timestamptz not null default now();
alter table crm.inbound add column fetch_attempts integer not null default 0;
