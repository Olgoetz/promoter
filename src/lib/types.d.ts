interface HelmValueFile {
  path: string;
  field: string;
  onMerge: boolean;
  onRelease: boolean;
}

interface ArgoManifest {
  path: string;
  field: string;
}

interface HelmConfig {
  chartPath: string;
  valueFiles: HelmValueFile[];
}

interface ArgoConfig {
  manifests: ArgoManifest[];
}

interface PromoterConfig {
  owner: string;
  repo: string;
  helm?: HelmConfig;
  argo?: ArgoConfig;
}
