# Switchboard

## Developing

### Environment setup

Copy the example environment. You may need to update the database connection string.

```
cp .env.example .env
vi .env
```

### Install dependencies

```
# With Node 24.2
yarn install
```

### Create databases:

```
psql -c "create database switchboard;"
psql -c "create database switchboard_test;"
```

Switchboard alters owners of many function to "postgres", which can
throw errors (especially on postgres installed through homebrew on macOS),
create a postgres user

```
psql -c "create user postgres;"
```

### Bootstrap database and run tests

Switchboard runs on PostgreSQL 18 with TimescaleDB.

[Install timescaledb](https://docs.timescale.com/install/latest/self-hosted/)

```
NODE_ENV=development dotenv -- yarn bootstrap-db
NODE_ENV=test dotenv -- yarn bootstrap-db

# Run tests
yarn test
```

### Start dev server

```
# Run server in watch mode
yarn dev
```

## Releasing

Releases are managed by [release-please](https://github.com/googleapis/release-please).
On every push to `main`, it opens or updates a release PR with the next version
and changelog entries, based on the Conventional Commits since the last release.

Merging that PR tags the release, creates the GitHub release, and publishes the
Docker image.

To choose the version yourself, add a `Release-As: 7.0.0` footer to a commit on
`main`.

## Deploying

?
