-- The gallery-management API checks active Beautiful You membership before using
-- service_role. Give its server-side management operations only the table access
-- they use; do not grant these privileges to browser-facing roles.
grant select, insert, update on table beautiful_you.gallery_categories to service_role;
grant select, insert, update on table beautiful_you.gallery_albums to service_role;
