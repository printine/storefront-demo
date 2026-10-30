/** Current local Android test-build certificate; replace/add the Play signing
 * certificate when a production Android signing key is introduced. */
export function GET() {
  return Response.json([{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app", package_name: "com.printine.index",
      sha256_cert_fingerprints: ["BA:D5:7D:49:A3:E8:B1:AA:9A:2D:BF:B9:92:75:F1:DC:C8:6D:01:E8:80:FC:16:80:86:2B:E0:09:C9:EA:FE:8F"],
    },
  }], { headers: { "Cache-Control": "public, max-age=300" } });
}
