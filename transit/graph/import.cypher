// Charlie Maps GTFS import contract. The Python builder sends these row shapes in
// bounded UNWIND transactions. Re-running a batch MERGEs nodes and relationships.
// The executable importer is transit/tools/build-graph-import.py.

// Node template (label-specific canonical key):
// UNWIND $rows AS row
// MERGE (n:Stop {id: row.id}) SET n += row;
// For FeedBatch, StopTime, Transfer, Pathway and CalendarDate use row.key.

// Static graph relationships:
// (FeedBatch)-[:CONTAINS]->(Agency|Line|Route|RoutePattern|Stop|ServiceCalendar|
//   CalendarDate|Trip|StopTime|Shape|Transfer|Pathway)
// (Line)-[:HAS_ROUTE]->(Route)-[:HAS_PATTERN]->(RoutePattern)
// (RoutePattern)-[:CALLS_AT {sequence}]->(Stop)
// (Route)-[:RUNS_TRIP]->(Trip)-[:USES_SERVICE]->(ServiceCalendar)
// (Trip)-[:HAS_CALL]->(StopTime)-[:AT_STOP]->(Stop)
// (StopTime)-[:NEXT_CALL]->(StopTime)
// (Trip)-[:FOLLOWS_SHAPE]->(Shape), (ServiceCalendar)-[:HAS_EXCEPTION]->(CalendarDate)
// (Stop)-[:PART_OF_STATION]->(Stop)
// (Stop)-[:CONNECTED_BY]->(Transfer|Pathway)

// The importer intentionally does not delete an older known-good batch. A deployment
// can promote/retire batches after validation with an explicitly reviewed Cypher job.
