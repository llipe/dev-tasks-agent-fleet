-- Step 2 of 20261227-tower-live-panel-v130. Run only by step-2-probe-endpoint.sh after approval.
-- The token and the signing secret are generated here; neither is returned.
begin;

insert into webhook_endpoints (name, url_token, source, is_enabled, event_allowlist)
values ('release-gate probe (no rules)',
        translate(encode(gen_random_bytes(32), 'base64'), '+/=', '-_'),
        'github', true, array['ping']);

-- a secret nobody keeps: the probe only needs signature checks to run and fail
select webhook.set_endpoint_secret(
  (select id from webhook_endpoints where name = 'release-gate probe (no rules)'),
  encode(gen_random_bytes(32), 'hex'));

commit;
