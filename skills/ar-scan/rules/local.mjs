// Local mode: the product and what it depends on start on a laptop, the
// configuration it needs is documented, and no real .env is committed.

import { ENV_EXAMPLE, FIXTURE, basename } from "../lib/repo.mjs";
import { at, fail, na, pass, warn } from "../lib/result.mjs";

const COMPOSE = /(^|\/)(docker-)?compose(\.[\w-]+)?\.ya?ml$/;
const LOCAL_STACK = /(^|\/)(Tiltfile|skaffold\.ya?ml|devbox\.json|kind(-config)?\.ya?ml|\.devcontainer\/devcontainer\.json|\.devcontainer\.json)$/;
const SERVICE_CLIENTS =
  /["'\s=](pg|postgres|psycopg2?|psycopg\[[^\]]*\]|asyncpg|sqlalchemy|prisma|@prisma\/client|typeorm|sequelize|drizzle-orm|mysql2?|pymysql|mongodb|mongoose|pymongo|motor|redis|ioredis|valkey|kafkajs|confluent-kafka|aiokafka|amqplib|pika|celery|clickhouse[\w-]*|@clickhouse\/client|elasticsearch|opensearch-py|@opensearch-project\/opensearch|nats|sqlx|diesel|tokio-postgres|deadpool-postgres|jackc\/pgx|go-redis|gorm)["'\s=<>~^@,\]]/;
const READS_ENV =
  /process\.env\.|process\.env\[|os\.environ|os\.getenv\(|\bgetenv\(|std::env::var|env::var\(|os\.Getenv\(|BaseSettings\b|import\.meta\.env\.|ENV\[["']/;
const SOURCE = /\.(ts|tsx|js|mjs|cjs|py|rs|go|rb)$/;
const MANIFEST = /(^|\/)(package\.json|pyproject\.toml|requirements[\w.-]*\.txt|Cargo\.toml|go\.mod|Gemfile)$/;

function composeFiles(repo) {
  return repo.files.filter((f) => COMPOSE.test(f) && !FIXTURE.test(f));
}

// The first manifest line naming a database, cache or broker client.
function serviceDependency(repo) {
  for (const rel of repo.files.filter((f) => MANIFEST.test(f) && !FIXTURE.test(f))) {
    const place = repo.placeOf(rel, SERVICE_CLIENTS);
    if (place) return place;
  }
  return null;
}

export const rules = [
  {
    id: "local.stack",
    category: "local",
    severity: "medium",
    title: "Backing services start locally with one command (compose, devcontainer or testcontainers)",
    run(repo) {
      const dependency = serviceDependency(repo);
      if (!dependency) return na("No database, cache or broker client in the manifests.");
      const compose = composeFiles(repo);
      if (compose.length)
        return pass(
          `Compose: ${compose.join(", ")}.`,
          compose.map((f) => at(f)),
        );
      const stack = repo.files.find((f) => LOCAL_STACK.test(f));
      if (stack) return pass(`Local stack: ${stack}.`, [at(stack)]);
      const testcontainers = repo.files.find((f) => MANIFEST.test(f) && /testcontainers/.test(repo.read(f) ?? ""));
      if (testcontainers) return pass("Tests start their services with testcontainers.", [at(testcontainers)]);
      return fail("The code talks to a database, cache or broker, and nothing starts one locally.", [dependency]);
    },
  },
  {
    id: "local.compose-healthchecks",
    category: "local",
    severity: "low",
    title: "Compose services that others wait on declare a healthcheck",
    run(repo) {
      const files = composeFiles(repo).filter((f) => /depends_on\s*:/.test(repo.read(f) ?? ""));
      if (files.length === 0) return na("No compose service depends on another.");
      const bad = files.filter((f) => !/healthcheck\s*:/.test(repo.read(f) ?? "") || !/condition\s*:\s*service_healthy/.test(repo.read(f) ?? ""));
      return bad.length
        ? warn(
            "depends_on waits only for a container to start, not for it to be ready.",
            bad.map((f) => at(f)),
          )
        : pass("Dependents wait for service_healthy.");
    },
  },
  {
    id: "local.env-example",
    category: "local",
    severity: "medium",
    title: "An example env file lists every setting the code reads",
    run(repo) {
      if (!serviceDependency(repo) && composeFiles(repo).length === 0 && !repo.files.some((f) => /(^|\/)(Dockerfile|Containerfile)(\.[\w.-]+)?$/.test(f))) {
        return na("No service: no image, compose file or backing-service client.");
      }
      const example = repo.files.find((f) => ENV_EXAMPLE.test(basename(f)));
      let reads = null;
      for (const rel of repo.files) {
        if (!SOURCE.test(rel) || /(^|\/)(test|tests|__tests__|fixtures?|examples?|scripts)\/|(^|\/)build\.rs$/.test(rel)) continue;
        reads = repo.placeOf(rel, READS_ENV);
        if (reads) break;
      }
      if (!reads) return na("The code reads no environment variables the scanner can see.");
      return example
        ? pass(`Settings are listed in ${example}.`, [at(example)])
        : warn("The code reads environment variables and no .env.example lists them.", [reads]);
    },
  },
  {
    id: "local.env-not-committed",
    category: "local",
    severity: "high",
    title: "No real .env file is committed or left unignored",
    run(repo) {
      if (!repo.inGit) return na("Not a git checkout.");
      const isEnv = (f) => /^\.env(\..+)?$/.test(basename(f)) && !ENV_EXAMPLE.test(basename(f));
      const tracked = [...repo.tracked].filter(isEnv);
      const unignored = repo.files.filter((f) => isEnv(f) && !repo.tracked.has(f));
      if (tracked.length)
        return fail(
          `${tracked.length} .env files are committed; treat what they hold as leaked.`,
          tracked.map((f) => at(f)),
        );
      if (unignored.length)
        return fail(
          `${unignored.length} .env files are not ignored, so the next \`git add -A\` commits them.`,
          unignored.map((f) => at(f)),
        );
      return pass("No .env file is committed or unignored.");
    },
  },
];
