/** One tab of the settings: groups in a column, scrolling on their own. */
export const Page = ({ children }: { children: React.ReactNode }) => (
  <div className="h-full overflow-y-auto">
    <div className="mx-auto max-w-[720px] space-y-5 px-6 pt-5 pb-12">
      {children}
    </div>
  </div>
);
