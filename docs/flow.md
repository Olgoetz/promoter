# Promoter Flow

```mermaid
flowchart TD
    %% Triggers
    A[PR merged to main] --> B{VERSION file changed?}
    B -->|Yes| C[Create GitHub Release]
    B -->|No| D{promoter.yaml exists?}

    C --> E[release.created event]
    A --> D

    %% onMerge flow
    D -->|Yes| F{helm.valueFiles with onMerge: true?}
    D -->|No| Z[Done]
    F -->|No| Z
    F -->|Yes| G[Read PR comments for Image tag]
    G --> H{Image tag found?}
    H -->|No| Z
    H -->|Yes| I[Update onMerge valueFiles in target repo]
    I --> J[Open PR in target repo]
    J --> K[Comment on source PR with link]

    %% onRelease flow
    E --> L{promoter.yaml exists?}
    L -->|No| Z
    L -->|Yes| M{helm config?}

    M -->|Yes| N[Update onRelease valueFiles with VERSION]
    N --> O[Patch-bump Chart.yaml version]
    O --> P[Set appVersion = VERSION]
    P --> Q{argo config?}

    M -->|No| R{argo config?}
    R -->|Yes| S[Update argo manifests with VERSION]
    R -->|No| Z

    Q -->|Yes| T[Read new chart version from Chart.yaml]
    T --> U[Update argo manifests with chart version]
    U --> V[Open PR in target repo]
    Q -->|No| V

    S --> V
    V --> Z
```

## Summary

| Trigger                       | What gets updated                       | Value used                |
| ----------------------------- | --------------------------------------- | ------------------------- |
| PR merged (`onMerge`)         | helm valueFiles where `onMerge: true`   | Image tag from CI comment |
| Release created (`onRelease`) | helm valueFiles where `onRelease: true` | VERSION (release tag)     |
| Release created (`onRelease`) | Chart.yaml `version`                    | Patch bump of current     |
| Release created (`onRelease`) | Chart.yaml `appVersion`                 | VERSION (release tag)     |
| Release created (`onRelease`) | argo manifests `targetRevision`         | New chart version         |
