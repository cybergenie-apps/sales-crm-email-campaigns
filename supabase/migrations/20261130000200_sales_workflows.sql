alter table crm.contacts drop constraint contacts_email_key;
create unique index contacts_email_nonempty on crm.contacts (email) where email <> '';
alter table crm.contacts
  add constraint contacts_reachable check (email <> '' or length(trim(phone)) > 0),
  add column owner_id uuid references crm.members on delete set null,
  add column source text not null default '',
  add column custom jsonb not null default '{}',
  add column merged_into_id uuid references crm.contacts,
  add constraint contact_merge_state check (
    merged_into_id is null or (merged_into_id <> id and status = 'archived' and not opted_in)
  ),
  add constraint contact_opt_in_email check (email <> '' or not opted_in);
create index contacts_merge_lookup on crm.contacts (merged_into_id) where merged_into_id is not null;

alter table crm.companies add column custom jsonb not null default '{}';

alter table crm.stages add column probability smallint not null default 50 check (probability between 0 and 100);
update crm.stages set probability = case
  when outcome = 'won' then 100 when outcome = 'lost' then 0
  when name = 'New inquiry' then 10 when name = 'Qualified' then 40
  when name = 'Proposal' then 70 else 50 end;
alter table crm.stages add constraint stage_terminal_probability check (
  (outcome <> 'won' or probability = 100) and (outcome <> 'lost' or probability = 0)
);

alter table crm.deals
  add column closed_at timestamptz,
  add column loss_reason text not null default '',
  add column custom jsonb not null default '{}';

alter table crm.inquiries
  add column state text not null default 'new' check (state in ('new','working','converted','closed')),
  add column owner_id uuid references crm.members on delete set null,
  add column original_email text not null default '',
  add column deal_id uuid unique references crm.deals,
  add column resolved_at timestamptz,
  add column resolution_note text not null default '',
  add constraint inquiry_conversion check ((state = 'converted') = (deal_id is not null));
create index inquiries_by_queue on crm.inquiries (state,created_at desc);
create index inquiries_by_contact on crm.inquiries (contact_id);

create table crm.custom_fields (
  entity text not null check (entity in ('contact','company','deal')),
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  label text not null,
  kind text not null check (kind in ('text','number','date','boolean','select')),
  choices text[] not null default '{}',
  active boolean not null default true,
  primary key (entity,key)
);

alter table crm.tasks add column kind text not null default 'task' check (kind in ('task','call','meeting','email'));
alter table crm.enrollments add column paused_at timestamptz;
create table crm.journey_log (
  id bigint generated always as identity primary key,
  enrollment_id uuid not null references crm.enrollments,
  node_id text not null,
  event text not null,
  detail text not null default '',
  next_at timestamptz,
  happened_at timestamptz not null default clock_timestamp(),
  actor_id uuid references crm.members on delete set null
);
create index journey_log_by_run on crm.journey_log (enrollment_id,id desc);

alter table crm.outbox
  add column delivered_at timestamptz,
  add column tracking_at_send boolean,
  add column intent_key uuid unique;
create index outbox_enrollments on crm.outbox (enrollment_id) where enrollment_id is not null;
alter table crm.consent_history add column message_id uuid references crm.outbox;
create index attributed_opt_outs on crm.consent_history (message_id) where message_id is not null;
create unique index unique_marketing_click on crm.events ((detail->>'messageId')) where kind = 'email.clicked';

update crm.outbox o set delivered_at = e.delivered
from (select provider_id,min(happened_at) as delivered
      from crm.provider_events where kind = 'email.delivered' and handled_at is not null group by provider_id) e
where o.provider_id = e.provider_id;

grant select, insert, update, delete on crm.custom_fields, crm.journey_log to sales_crm_access;
grant usage, select on sequence crm.journey_log_id_seq to sales_crm_access;

alter table crm.inquiries add column task_id uuid references crm.tasks on delete set null;
alter table crm.inquiries add column confirmation_queued boolean not null default false;
