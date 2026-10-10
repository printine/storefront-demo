import { pageMetadata, SOURCE_CODE_URL } from "@/lib/seo";
import Link from "next/link";
import { InfoPage } from "@/components/InfoPage";

export const metadata = pageMetadata("About the Print on Demand Demo", "Explore Printine's interactive POD storefront demo, with product customization, design previews, test checkout and a Next.js reference implementation.", "/about");

export default function AboutPage() {
  return (
    <InfoPage eyebrow="Printine · Interactive demo" title="A print on demand demo you can try." lead="Explore how a personalized shopping experience works, from product to test order.">
      <h2>Try the POD shopping experience</h2>
      <p>Canvas & Co. is the sample store inside the Printine print on demand demo. Choose a product, add your artwork in the available designer, preview the result, and explore delivery options and test checkout.</p>
      <p>Checkout saves a test order without collecting payment. Connected Printine products can use Sandbox fulfillment to demonstrate order updates; no live production or shipping is arranged.</p>
      <div className="info-callout"><span>✳</span><div><strong>Your idea is the starting point.</strong><p>Explore the catalog and imagine the everyday object only you could make.</p></div></div>
      <h2>A storefront example for developers</h2>
      <p>The reference implementation uses Next.js, React and TypeScript, with a store admin for products, content, delivery settings and test orders. It connects to Printine through the unified Gateway.</p>
      <p>{SOURCE_CODE_URL ? <>The source is available on <a href={SOURCE_CODE_URL}>GitHub</a> so you can explore the implementation and run your own demo.</> : "A public source release is planned after the demo has completed validation."}</p>
      <Link className="btn dark" href="/shop">Try the demo ↗</Link>
    </InfoPage>
  );
}
