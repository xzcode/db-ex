#!/usr/bin/env bash
set -euo pipefail
name="dbex-v125-$$-$RANDOM"
mysql_name="$name-sql"
mongo_name="$name-mongo"
cleanup(){ docker rm -f "$mysql_name" "$mongo_name" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker run -d --name "$mysql_name" -e MYSQL_ROOT_PASSWORD=dbex-fixture-only -e MYSQL_ROOT_HOST=% -p 127.0.0.1::3306 mysql:8.4 --innodb-buffer-pool-size=64M --performance-schema=OFF --max-connections=30
docker run -d --name "$mongo_name" -p 127.0.0.1::27017 mongo:8.0 --wiredTigerCacheSizeGB 0.25
for i in $(seq 1 90); do
 if docker exec "$mysql_name" mysqladmin ping -h 127.0.0.1 -uroot -pdbex-fixture-only >/dev/null 2>&1 && docker exec "$mongo_name" mongosh --quiet --eval 'db.adminCommand({ping:1}).ok' 2>/dev/null | grep -qx 1; then break; fi
 sleep 1
done
export DBEX_SQL_MONGO_ISOLATED=1
export DBEX_SQL_MONGO_MYSQL_PORT="$(docker port "$mysql_name" 3306/tcp | sed 's/.*://')"
export DBEX_SQL_MONGO_MONGO_PORT="$(docker port "$mongo_name" 27017/tcp | sed 's/.*://')"
export DBEX_SQL_MONGO_MYSQL_PASSWORD=dbex-fixture-only
node --import tsx scripts/test-m12-sql-mongo.ts

# Single-node replica set advertises a loopback address that the driver can
# discover from the runner. Keep it isolated from externally reachable ports.
docker rm -f "$mongo_name" >/dev/null
mongo_name="$name-replica"
port="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')"
docker run -d --name "$mongo_name" --network host mongo:8.0 --bind_ip 127.0.0.1 --port "$port" --replSet dbex-v125-rs --wiredTigerCacheSizeGB 0.25
for i in $(seq 1 60); do
 if docker exec "$mongo_name" mongosh --port "$port" --quiet --eval 'db.adminCommand({ping:1}).ok' 2>/dev/null | grep -qx 1; then break; fi
 sleep 1
done
docker exec "$mongo_name" mongosh --port "$port" --quiet --eval "rs.initiate({_id:'dbex-v125-rs',members:[{_id:0,host:'127.0.0.1:$port'}]})"
for i in $(seq 1 60); do
 if docker exec "$mongo_name" mongosh --port "$port" --quiet --eval 'db.adminCommand({hello:1}).isWritablePrimary' 2>/dev/null | grep -qx true; then break; fi
 sleep 1
done
export DBEX_SQL_MONGO_MONGO_PORT="$port"
export DBEX_SQL_MONGO_REPLICA=1
node --import tsx scripts/test-m12-sql-mongo.ts
