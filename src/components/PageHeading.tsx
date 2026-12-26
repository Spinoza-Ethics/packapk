export function PageHeading() {
  return (
    <div className="mb-7 max-w-2xl">
      <h1
        className="font-display text-3xl font-semibold tracking-tight text-foreground sm:text-[34px]"
        style={{ textWrap: 'balance' }}
      >
        Turn any web app into an APK
      </h1>
      <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
        Upload a React, Vite, TypeScript, or HTML project zip, customize the icon and name, and
        download a signed Android package ready for your phone.
      </p>
    </div>
  );
}
