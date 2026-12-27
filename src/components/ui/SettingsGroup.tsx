import React from "react";

interface SettingsGroupProps {
  title?: string;
  description?: string;
  children: React.ReactNode;
}

export const SettingsGroup: React.FC<SettingsGroupProps> = ({
  title,
  description,
  children,
}) => (
  <section>
    {title && (
      <h2 className="mb-1.5 px-3.5 text-[13px] leading-[18px] font-semibold">
        {title}
      </h2>
    )}
    {description && (
      <p className="mb-1.5 px-3.5 text-[12px] leading-4 text-quiet">
        {description}
      </p>
    )}
    <div className="divide-y divide-line rounded-card border border-line px-3.5 text-[13px] leading-[18px] empty:hidden">
      {children}
    </div>
  </section>
);
