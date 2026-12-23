import { createHmac, randomUUID } from "node:crypto";

export interface AliyunWebofficeConfig {
  accessKeyId: string;
  accessKeySecret: string;
  securityToken?: string;
  region: string;
  ossBucket: string;
  ossPrefix: string;
  ossHost: string;
  immEndpoint: string;
  immProject: string;
}

export interface WebofficeTokenBundle {
  webofficeUrl: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiredTime: string;
  refreshTokenExpiredTime: string;
  requestId: string;
}

export interface PresignedOssUpload {
  uploadUrl: string;
  objectKey: string;
  sourceUri: string;
  contentType: string;
  expiresAt: number;
}

const EXTENSION_MIME: Readonly<Record<string, string>> = {
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pdf": "application/pdf",
};

export function normalizeAliyunRegion(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//iu, "")
    .replace(/\.aliyuncs\.com.*$/iu, "")
    .replace(/^(?:oss-|imm\.)/iu, "")
    .trim();
}

export function getAliyunWebofficeConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): AliyunWebofficeConfig | null {
  const accessKeyId = env.ALIYUN_ACCESS_KEY_ID?.trim() ?? "";
  const accessKeySecret = env.ALIYUN_ACCESS_KEY_SECRET?.trim() ?? "";
  const region = normalizeAliyunRegion(env.ALIYUN_REGION ?? "");
  const ossBucket = env.ALIYUN_OSS_BUCKET?.trim() ?? "";
  const immProject = env.ALIYUN_IMM_PROJECT?.trim() ?? "";

  if (!accessKeyId || !accessKeySecret || !region || !ossBucket || !immProject) {
    return null;
  }

  const rawPrefix = (env.ALIYUN_OSS_PREFIX?.trim() ?? "courseware/").replace(/^\/+/u, "");
  const ossPrefix = rawPrefix ? (rawPrefix.endsWith("/") ? rawPrefix : `${rawPrefix}/`) : "";
  const customOssEndpoint = env.ALIYUN_OSS_ENDPOINT?.trim().replace(/^https?:\/\//iu, "").replace(/\/+$/u, "");
  const ossHost = customOssEndpoint
    ? (customOssEndpoint.startsWith(`${ossBucket}.`) ? customOssEndpoint : `${ossBucket}.${customOssEndpoint}`)
    : `${ossBucket}.oss-${region}.aliyuncs.com`;
  const customImmEndpoint = env.ALIYUN_IMM_ENDPOINT?.trim().replace(/\/+$/u, "");
  const immEndpoint = customImmEndpoint
    ? (/^https?:\/\//iu.test(customImmEndpoint) ? customImmEndpoint : `https://${customImmEndpoint}`)
    : `https://imm.${region}.aliyuncs.com`;
  const securityToken = env.ALIYUN_SECURITY_TOKEN?.trim() || undefined;

  return {
    accessKeyId,
    accessKeySecret,
    securityToken,
    region,
    ossBucket,
    ossPrefix,
    ossHost,
    immEndpoint,
    immProject,
  };
}

export function isAliyunWebofficeConfigured(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return getAliyunWebofficeConfig(env) !== null;
}

/** RFC 3986 percent-encoding required by Alibaba Cloud POP RPC V1 signatures. */
export function popPercentEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/\+/gu, "%20")
    .replace(/\*/gu, "%2A")
    .replace(/%7E/giu, "~")
    .replace(/[!'()]/gu, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Sign an Alibaba Cloud POP RPC POST request (HMAC-SHA1, SignatureVersion 1.0). */
export function signAliyunRpcParams(
  params: Readonly<Record<string, string>>,
  accessKeySecret: string,
  method: "POST" | "GET" = "POST",
): { body: string; signature: string } {
  const sortedKeys = Object.keys(params).sort();
  const canonicalQuery = sortedKeys
    .map((key) => `${popPercentEncode(key)}=${popPercentEncode(params[key])}`)
    .join("&");
  const stringToSign = `${method}&${popPercentEncode("/")}&${popPercentEncode(canonicalQuery)}`;
  const signature = createHmac("sha1", `${accessKeySecret}&`)
    .update(stringToSign, "utf8")
    .digest("base64");
  return {
    signature,
    body: `${canonicalQuery}&Signature=${popPercentEncode(signature)}`,
  };
}

/** Sign an Alibaba Cloud OSS V1 PUT Object request. */
export function signAliyunOssPut(options: {
  accessKeyId: string;
  accessKeySecret: string;
  bucket: string;
  objectKey: string;
  contentType: string;
  date: string;
  ossHeaders?: Readonly<Record<string, string>>;
}): string {
  const canonicalHeaders = Object.entries(options.ossHeaders ?? {})
    .map(([key, val]) => [key.toLowerCase().trim(), val.trim()] as const)
    .filter(([key]) => key.startsWith("x-oss-"))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, val]) => `${key}:${val}\n`)
    .join("");
  const canonicalResource = `/${options.bucket}/${options.objectKey}`;
  const stringToSign = `PUT\n\n${options.contentType}\n${options.date}\n${canonicalHeaders}${canonicalResource}`;
  const signature = createHmac("sha1", options.accessKeySecret)
    .update(stringToSign, "utf8")
    .digest("base64");
  return `OSS ${options.accessKeyId}:${signature}`;
}

function extractExtension(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : "";
}

export function getCoursewareContentType(fileName: string): string {
  const ext = extractExtension(fileName);
  return EXTENSION_MIME[ext] ?? "application/octet-stream";
}

export function createCoursewareObjectKey(
  config: AliyunWebofficeConfig,
  fileName: string,
  nowMs = Date.now(),
): string {
  const ext = extractExtension(fileName);
  const day = new Date(nowMs).toISOString().slice(0, 10);
  return `${config.ossPrefix}${day}/${randomUUID()}${ext}`;
}

export function isValidCoursewareObjectKey(
  config: AliyunWebofficeConfig,
  objectKey: string,
): boolean {
  if (!objectKey || objectKey.startsWith("/") || objectKey.length > 512) {
    return false;
  }
  if (config.ossPrefix && !objectKey.startsWith(config.ossPrefix)) {
    return false;
  }
  if (/(?:\.\.|\\|\?|#|[\u0000-\u001f])/u.test(objectKey)) {
    return false;
  }
  const ext = extractExtension(objectKey);
  return Object.prototype.hasOwnProperty.call(EXTENSION_MIME, ext);
}

/** Generate an Alibaba Cloud OSS V1 presigned PUT URL for direct browser upload. */
export function createPresignedOssPutUrl(
  config: AliyunWebofficeConfig,
  fileName: string,
  ttlSeconds = 600,
  nowMs = Date.now(),
): PresignedOssUpload {
  const expiresAt = Math.floor(nowMs / 1000) + ttlSeconds;
  const objectKey = createCoursewareObjectKey(config, fileName, nowMs);
  const contentType = getCoursewareContentType(fileName);
  const canonicalResource = config.securityToken
    ? `/${config.ossBucket}/${objectKey}?security-token=${config.securityToken}`
    : `/${config.ossBucket}/${objectKey}`;
  const stringToSign = `PUT\n\n${contentType}\n${expiresAt}\n${canonicalResource}`;
  const signature = createHmac("sha1", config.accessKeySecret)
    .update(stringToSign, "utf8")
    .digest("base64");

  const encodedPath = objectKey.split("/").map(encodeURIComponent).join("/");
  const queryParts = [
    `OSSAccessKeyId=${encodeURIComponent(config.accessKeyId)}`,
    `Expires=${expiresAt}`,
    `Signature=${encodeURIComponent(signature)}`,
  ];
  if (config.securityToken) {
    queryParts.push(`security-token=${encodeURIComponent(config.securityToken)}`);
  }

  return {
    uploadUrl: `https://${config.ossHost}/${encodedPath}?${queryParts.join("&")}`,
    objectKey,
    sourceUri: `oss://${config.ossBucket}/${objectKey}`,
    contentType,
    expiresAt,
  };
}

function parseOssErrorXml(xml: string, status: number): string {
  const code = xml.match(/<Code>([^<]+)<\/Code>/u)?.[1];
  const message = xml.match(/<Message>([^<]+)<\/Message>/u)?.[1];
  if (code || message) {
    return `阿里云 OSS 上传失败（${code ?? status}）：${message ?? "请检查 Bucket 与密钥配置"}`;
  }
  return `阿里云 OSS 上传失败（HTTP ${status}）`;
}

export async function uploadCoursewareToOss(
  config: AliyunWebofficeConfig,
  fileName: string,
  bytes: Uint8Array,
  fetchImpl: typeof fetch = fetch,
): Promise<{ objectKey: string; sourceUri: string }> {
  const ext = extractExtension(fileName);
  const contentType = EXTENSION_MIME[ext] ?? "application/octet-stream";
  const day = new Date().toISOString().slice(0, 10);
  const objectKey = `${config.ossPrefix}${day}/${randomUUID()}${ext}`;
  const date = new Date().toUTCString();
  const ossHeaders: Record<string, string> = {
    "x-oss-object-acl": "private",
  };
  if (config.securityToken) {
    ossHeaders["x-oss-security-token"] = config.securityToken;
  }
  const authorization = signAliyunOssPut({
    accessKeyId: config.accessKeyId,
    accessKeySecret: config.accessKeySecret,
    bucket: config.ossBucket,
    objectKey,
    contentType,
    date,
    ossHeaders,
  });

  const encodedPath = objectKey.split("/").map(encodeURIComponent).join("/");
  const url = `https://${config.ossHost}/${encodedPath}`;
  const response = await fetchImpl(url, {
    method: "PUT",
    headers: {
      Authorization: authorization,
      "Content-Type": contentType,
      Date: date,
      ...ossHeaders,
    },
    body: Buffer.from(bytes),
    signal: AbortSignal.timeout(25_000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(parseOssErrorXml(errText, response.status));
  }

  return {
    objectKey,
    sourceUri: `oss://${config.ossBucket}/${objectKey}`,
  };
}

interface ImmWebofficeApiResponse {
  WebofficeURL?: string;
  AccessToken?: string;
  RefreshToken?: string;
  AccessTokenExpiredTime?: string;
  RefreshTokenExpiredTime?: string;
  RequestId?: string;
  Code?: string;
  Message?: string;
}

async function callImmRpc(
  config: AliyunWebofficeConfig,
  action: "GenerateWebofficeToken" | "RefreshWebofficeToken",
  businessParams: Readonly<Record<string, string>>,
  fetchImpl: typeof fetch = fetch,
): Promise<ImmWebofficeApiResponse> {
  const params: Record<string, string> = {
    Action: action,
    Format: "JSON",
    Version: "2020-09-30",
    AccessKeyId: config.accessKeyId,
    SignatureMethod: "HMAC-SHA1",
    SignatureVersion: "1.0",
    SignatureNonce: randomUUID(),
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/u, "Z"),
    ...businessParams,
  };
  if (config.securityToken) {
    params.SecurityToken = config.securityToken;
  }

  const { body } = signAliyunRpcParams(params, config.accessKeySecret, "POST");
  const response = await fetchImpl(`${config.immEndpoint}/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      Accept: "application/json",
    },
    body,
    signal: AbortSignal.timeout(15_000),
  });

  const payload = (await response.json().catch(() => ({}))) as ImmWebofficeApiResponse;
  if (!response.ok || payload.Code) {
    const code = payload.Code ?? `HTTP_${response.status}`;
    const msg = payload.Message ?? "请检查阿里云 IMM 项目名称、区域及 RAM 权限";
    throw new Error(`阿里云 IMM WebOffice 调用失败（${code}）：${msg}`);
  }
  return payload;
}

export async function generateAliyunWebofficeToken(
  config: AliyunWebofficeConfig,
  options: {
    sourceUri: string;
    fileName: string;
    userId: string;
    userName: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<WebofficeTokenBundle> {
  const payload = await callImmRpc(
    config,
    "GenerateWebofficeToken",
    {
      ProjectName: config.immProject,
      SourceURI: options.sourceUri,
      Filename: options.fileName,
      Permission: JSON.stringify({
        Readonly: true,
        Rename: false,
        History: false,
        Copy: false,
        Export: false,
        Print: false,
      }),
      User: JSON.stringify({
        Id: options.userId,
        Name: options.userName,
      }),
    },
    fetchImpl,
  );

  if (!payload.WebofficeURL || !payload.AccessToken || !payload.RefreshToken) {
    throw new Error("阿里云 IMM 未返回完整的 WebOffice 预览凭证。");
  }

  return {
    webofficeUrl: payload.WebofficeURL,
    accessToken: payload.AccessToken,
    refreshToken: payload.RefreshToken,
    accessTokenExpiredTime: payload.AccessTokenExpiredTime ?? "",
    refreshTokenExpiredTime: payload.RefreshTokenExpiredTime ?? "",
    requestId: payload.RequestId ?? "",
  };
}

export async function refreshAliyunWebofficeToken(
  config: AliyunWebofficeConfig,
  options: {
    accessToken: string;
    refreshToken: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<Omit<WebofficeTokenBundle, "webofficeUrl">> {
  const payload = await callImmRpc(
    config,
    "RefreshWebofficeToken",
    {
      ProjectName: config.immProject,
      AccessToken: options.accessToken,
      RefreshToken: options.refreshToken,
    },
    fetchImpl,
  );

  if (!payload.AccessToken || !payload.RefreshToken) {
    throw new Error("阿里云 IMM 刷新 WebOffice 凭证失败。");
  }

  return {
    accessToken: payload.AccessToken,
    refreshToken: payload.RefreshToken,
    accessTokenExpiredTime: payload.AccessTokenExpiredTime ?? "",
    refreshTokenExpiredTime: payload.RefreshTokenExpiredTime ?? "",
    requestId: payload.RequestId ?? "",
  };
}
