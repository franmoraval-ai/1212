-- Data recovery for the four historical round definitions recovered from round_reports.
-- Restored rounds remain inactive until an L4 confirms their frequency and activates them.
begin;

update public.operation_catalog
set is_active = true
where id in (
  'bdc06540-d68e-4ef5-899d-a35f032c92e8',
  '70fd5379-88dc-4b32-83a4-7572b79a0b56',
  '5b53126d-1d7d-41ce-9786-ab2e15c9fad3',
  '545248bd-10c0-41a3-bfd5-1ee674dee45d'
);

insert into public.rounds (
  id,
  name,
  post,
  status,
  frequency,
  checkpoints,
  operation_id,
  puesto_base,
  operation_catalog_id
)
values
  (
    '8d8f4e7e-3f8f-4f78-a8b1-60aa6d1a7b01',
    'Ronda nocturna',
    'CECUDI LOTTO',
    'Inactiva',
    null,
    '[{"name":"Lotto1","lat":9.906047,"lng":-84.074332,"nfcCodes":["04:7e:a2:5d:cb:2a:81"]},{"name":"Lotto2","lat":9.906215,"lng":-84.074419,"nfcCodes":["04:8d:b7:5d:cb:2a:81"]},{"name":"Lotto3","lat":9.905918,"lng":-84.074426,"nfcCodes":["04:bd:5f:5d:cb:2a:81"]}]'::jsonb,
    'MUNICIPALIDAD DESAMPARADOS',
    'CECUDI LOTTO',
    'bdc06540-d68e-4ef5-899d-a35f032c92e8'
  ),
  (
    '8d8f4e7e-3f8f-4f78-a8b1-60aa6d1a7b02',
    'Ronda nocturna',
    'CECUDI SAN JUAN',
    'Inactiva',
    null,
    '[{"name":"Interna","lat":9.880244,"lng":-84.082111,"nfcCodes":["04:ce:7b:5d:cb:2a:81"]},{"name":"Entrada principal","lat":9.880233,"lng":-84.081968,"nfcCodes":["04:9c:c5:5d:cb:2a:81"]},{"name":"Puerta de atrás","lat":9.880307,"lng":-84.082192,"nfcCodes":["04:89:fe:5d:cb:2a:81"]}]'::jsonb,
    'MUNICIPALIDAD DESAMPARADOS',
    'CECUDI SAN JUAN',
    '545248bd-10c0-41a3-bfd5-1ee674dee45d'
  ),
  (
    '8d8f4e7e-3f8f-4f78-a8b1-60aa6d1a7b03',
    'Rondas cementerio general',
    'CEMENTERIO GENERAL',
    'Inactiva',
    null,
    '[{"name":"Cementerio 1 central","lat":9.904185,"lng":-84.069667,"nfcCodes":["04:fc:1a:5f:cb:2a:81"]},{"name":"Cementerio 2 central","lat":9.903355,"lng":-84.070266,"nfcCodes":["04:13:ba:5e:cb:2a:81"]},{"name":"Cementerio bóvedas bajo techo","lat":9.902863,"lng":-84.070678,"nfcCodes":["04:c4:a2:5e:cb:2a:81"]},{"name":"Cementerio bodega motos","lat":9.904649,"lng":-84.070999,"nfcCodes":["04:eb:c8:5f:cb:2a:81"]}]'::jsonb,
    'MUNICIPALIDAD DESAMPARADOS',
    'CEMENTERIO GENERAL',
    '70fd5379-88dc-4b32-83a4-7572b79a0b56'
  ),
  (
    '8d8f4e7e-3f8f-4f78-a8b1-60aa6d1a7b04',
    'Ronda nocturna',
    'CENTRO CIVICO',
    'Inactiva',
    null,
    '[{"name":"Punto 1","lat":9.873023,"lng":-84.066812,"nfcCodes":["04:bb:9a:5d:cb:2a:81"]},{"name":"Punto 2","lat":9.873117,"lng":-84.066552,"nfcCodes":["04:a8:cf:5f:cb:2a:81"]},{"name":"Punto 3","lat":9.873449,"lng":-84.066481,"nfcCodes":["04:46:d6:5e:cb:2a:81"]},{"name":"Punto 4","lat":9.873676,"lng":-84.066122,"nfcCodes":["04:c1:a5:5e:cb:2a:81"]}]'::jsonb,
    'MUNICIPALIDAD DESAMPARADOS',
    'CENTRO CIVICO',
    '5b53126d-1d7d-41ce-9786-ab2e15c9fad3'
  )
on conflict (id) do update
set
  name = excluded.name,
  post = excluded.post,
  status = excluded.status,
  frequency = excluded.frequency,
  checkpoints = excluded.checkpoints,
  operation_id = excluded.operation_id,
  puesto_base = excluded.puesto_base,
  operation_catalog_id = excluded.operation_catalog_id;

commit;
