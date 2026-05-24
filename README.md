# 🤖 Promoter

A [Probot](https://probot.github.io/) GitHub App that automates continuous delivery promotion. When code is merged or released, Promoter opens PRs in your deployment repo to update image tags, Helm chart versions, and ArgoCD manifests.

## ⚙️ How It Works

Promoter listens to two GitHub events:

**🔀 PR merged to main/master (`pull_request.closed`)**

1. If a `VERSION` file exists in the repo, creates a GitHub Release with auto-generated release notes.
2. If `.github/promoter.yaml` has `onMerge: true` value files, extracts the image tag from CI comments on the PR and opens a promotion PR in the target repo.

**🏷️ Release created (`release.created`)**

1. Updates Helm value files marked `onRelease: true` with the release version.
2. Patch-bumps `Chart.yaml` version and sets `appVersion` to the release tag.
3. Updates ArgoCD manifests with the new version.
4. Opens a single PR in the target deployment repo with all changes.

See [docs/flow.md](docs/flow.md) for a detailed flowchart.

## 📝 Configuration

Place a `.github/promoter.yaml` in your source repository:

```yaml
owner: "myorg"
repo: "deployment-config"

helm:
  chartPath: "./Chart.yaml"
  valueFiles:
    - path: "./values-nonprod.yaml"
      field: "image.tag"
      onMerge: true # update on PR merge with CI image tag
      onRelease: true # update on release with version tag
    - path: "./values-prod.yaml"
      field: "image.tag"
      onMerge: false
      onRelease: true

argo:
  manifests:
    - path: "./envs/prod/apps/myapp.yaml"
      field: "targetRevision"
```

| Field                         | Description                                                       |
| ----------------------------- | ----------------------------------------------------------------- |
| `owner` / `repo`              | Target deployment repository where PRs are opened                 |
| `helm.chartPath`              | Path to `Chart.yaml` in the target repo (patch-bumped on release) |
| `helm.valueFiles[].path`      | Path to a Helm values file in the target repo                     |
| `helm.valueFiles[].field`     | Dot-notation key to update (e.g. `image.tag`)                     |
| `helm.valueFiles[].onMerge`   | Update this file when a PR is merged (uses CI image tag)          |
| `helm.valueFiles[].onRelease` | Update this file when a release is created (uses version tag)     |
| `argo.manifests[].path`       | Path to an ArgoCD Application manifest in the target repo         |
| `argo.manifests[].field`      | Key to update with the new version (e.g. `targetRevision`)        |

## 🐳 Image Tag Detection (onMerge)

For the `onMerge` flow, Promoter scans PR comments for a line matching:

```
Image (PR): ghcr.io/myorg/myapp:sha-abc1234
```

It extracts the tag portion (e.g. `sha-abc1234`) and uses it to update the configured value files. This is typically posted by a CI workflow after building and pushing the container image.

## 🚀 Setup

### 1. Create a GitHub App

Required permissions:

- **Repository → Contents**: Read & Write (to read VERSION, create releases, and commit to target repos)
- **Repository → Pull Requests**: Read & Write (to open promotion PRs)
- **Repository → Issues**: Read & Write (to post comments on source PRs)

Subscribe to events:

- `pull_request`
- `release`

### 2. Install & Run

```bash
# Install dependencies
npm install

# Build TypeScript
npm run build

# Set environment variables
export APP_ID=<your-app-id>
export PRIVATE_KEY_PATH=./priv-key.pem
export WEBHOOK_SECRET=<your-webhook-secret>

# Start the app
npm start
```

### 3. Development

```bash
# Run with auto-reload on file changes
npm run dev

# Run tests
npm test

# Lint
npm run lint
```

Use [smee.io](https://smee.io/) to forward webhooks to your local machine during development.

## 🐋 Deployment

### Docker

```bash
docker build -t promoter .
docker run -p 3000:3000 \
  -e APP_ID=... \
  -e PRIVATE_KEY=... \
  -e WEBHOOK_SECRET=... \
  promoter
```

### ☸️ Kubernetes / OpenShift (Helm)

A Helm chart is included in `chart/`:

```bash
helm install promoter ./chart \
  --set secret.appId=<app-id> \
  --set secret.webhookSecret=<secret> \
  --set secret.privateKey="$(cat priv-key.pem)"
```

The chart creates a Deployment, Service, Secret, and (on OpenShift) a Route with TLS edge termination.

## 📁 Project Structure

```
src/
├── index.ts                        # App entry point — registers event handlers
├── handlers/
│   ├── pull_request.closed.ts      # PR merge → release creation + onMerge promotion
│   └── release.created.ts          # Release → onRelease promotion (helm + argo)
└── lib/
    ├── promote.ts                  # Shared utilities (file fetch, YAML replace, PR creation)
    └── types.d.ts                  # TypeScript interfaces for PromoterConfig
```

## 📄 License

MIT
