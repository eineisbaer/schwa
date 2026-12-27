import React from "react";
import SelectComponent from "react-select";
import CreatableSelect from "react-select/creatable";
import type {
  ActionMeta,
  Props as ReactSelectProps,
  SingleValue,
  StylesConfig,
} from "react-select";

export type SelectOption = {
  value: string;
  label: string;
  isDisabled?: boolean;
};

type BaseProps = {
  value: string | null;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  isLoading?: boolean;
  isClearable?: boolean;
  onChange: (value: string | null, action: ActionMeta<SelectOption>) => void;
  onBlur?: () => void;
  className?: string;
  formatCreateLabel?: (input: string) => string;
};

type CreatableProps = {
  isCreatable: true;
  onCreateOption: (value: string) => void;
};

type NonCreatableProps = {
  isCreatable?: false;
  onCreateOption?: never;
};

export type SelectProps = BaseProps & (CreatableProps | NonCreatableProps);

const selectStyles: StylesConfig<SelectOption, false> = {
  control: (base, state) => ({
    ...base,
    minHeight: 32,
    borderRadius: 7,
    borderColor: state.isFocused ? "var(--color-accent)" : "var(--color-line)",
    boxShadow: "none",
    backgroundColor: "var(--color-ground)",
    fontSize: 13,
    ":hover": { borderColor: "var(--color-edge)" },
  }),
  valueContainer: (base) => ({ ...base, paddingInline: 10, paddingBlock: 0 }),
  input: (base) => ({
    ...base,
    margin: 0,
    paddingBlock: 0,
    color: "var(--color-print)",
  }),
  singleValue: (base) => ({ ...base, color: "var(--color-print)" }),
  indicatorSeparator: () => ({ display: "none" }),
  dropdownIndicator: (base) => ({
    ...base,
    padding: 6,
    color: "var(--color-quiet)",
    ":hover": { color: "var(--color-print)" },
  }),
  clearIndicator: (base) => ({
    ...base,
    padding: 6,
    color: "var(--color-quiet)",
    ":hover": { color: "var(--color-print)" },
  }),
  menu: (base) => ({
    ...base,
    zIndex: 30,
    borderRadius: 11,
    backgroundColor: "var(--color-ground)",
    border: "1px solid var(--color-line)",
    boxShadow: "0 10px 34px rgb(0 0 0 / 0.2)",
    fontSize: 13,
  }),
  menuList: (base) => ({ ...base, padding: 6 }),
  option: (base, state) => ({
    ...base,
    borderRadius: 5,
    backgroundColor: state.isSelected
      ? "var(--color-accent-wash)"
      : state.isFocused
        ? "var(--color-fill)"
        : "transparent",
    color: state.isDisabled ? "var(--color-quiet)" : "var(--color-print)",
    cursor: state.isDisabled ? "default" : "pointer",
  }),
  placeholder: (base) => ({ ...base, color: "var(--color-quiet)" }),
};

export const Select: React.FC<SelectProps> = React.memo(
  ({
    value,
    options,
    placeholder,
    disabled,
    isLoading,
    isClearable = true,
    onChange,
    onBlur,
    className = "",
    isCreatable,
    formatCreateLabel,
    onCreateOption,
  }) => {
    const selectValue = React.useMemo(() => {
      if (!value) return null;
      const existing = options.find((option) => option.value === value);
      if (existing) return existing;
      return { value, label: value, isDisabled: false };
    }, [value, options]);

    const handleChange = (
      option: SingleValue<SelectOption>,
      action: ActionMeta<SelectOption>,
    ) => {
      onChange(option?.value ?? null, action);
    };

    const sharedProps: Partial<ReactSelectProps<SelectOption, false>> = {
      className,
      classNamePrefix: "app-select",
      value: selectValue,
      options,
      onChange: handleChange,
      placeholder,
      isDisabled: disabled,
      isLoading,
      onBlur,
      isClearable,
      styles: selectStyles,
    };

    if (isCreatable) {
      return (
        <CreatableSelect<SelectOption, false>
          {...sharedProps}
          onCreateOption={onCreateOption}
          formatCreateLabel={formatCreateLabel}
        />
      );
    }

    return <SelectComponent<SelectOption, false> {...sharedProps} />;
  },
);

Select.displayName = "Select";
