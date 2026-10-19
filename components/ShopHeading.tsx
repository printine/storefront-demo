export function ShopHeading({ category = "All products" }: { category?: string }) {
  return <div className="shophead">
    <div className="ey">The collection / {category}</div>
    <h1 className="title">Find your next <em>favorite.</em></h1>
    <p>Pick a starting point, then make it unmistakably yours.</p>
  </div>;
}
