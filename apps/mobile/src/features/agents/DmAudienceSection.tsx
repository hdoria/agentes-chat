import type { AgentDmAudience } from "@agenteschat/client";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { GroupedFooter, GroupedHeader, GroupedList, GroupedRow, SearchField } from "@/ui";
import { Gap } from "../settings/parts";
import { Face } from "../shared/Face";
import { useDirectory } from "../shared/hooks";
import { tapHaptic } from "../shared/parts";

const MODES = ["inherit", "none", "people"] as const;

export function DmAudienceSection({
  value,
  onChange,
}: {
  value: AgentDmAudience;
  onChange: (next: AgentDmAudience) => void;
}) {
  const { t } = useTranslation();
  const { memberById } = useDirectory();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const people = [...memberById.values()];
  const visible = needle
    ? people.filter((person) => person.name.toLocaleLowerCase().includes(needle) || person.handle.includes(needle))
    : people;
  const flip = (id: string) => {
    tapHaptic();
    onChange({
      ...value,
      userIds: value.userIds.includes(id) ? value.userIds.filter((userId) => userId !== id) : [...value.userIds, id],
    });
  };
  return (
    <>
      <GroupedHeader>{t("audience.dm.title")}</GroupedHeader>
      <GroupedList>
        {MODES.map((mode) => (
          <GroupedRow
            key={mode}
            label={t(`audience.dm.${mode}`)}
            labelLines={2}
            checked={value.mode === mode}
            onPress={() => {
              tapHaptic();
              setQuery("");
              onChange({ ...value, mode });
            }}
          />
        ))}
      </GroupedList>
      <GroupedFooter>{t("audience.dm.hint")}</GroupedFooter>
      {value.mode === "people" ? (
        <>
          {people.length > 8 ? (
            <>
              <Gap />
              <SearchField
                raised
                value={query}
                onChangeText={setQuery}
                placeholder={t("rolesPage.searchPeople")}
                accessibilityLabel={t("rolesPage.searchPeople")}
                autoCorrect={false}
              />
            </>
          ) : null}
          {visible.length ? (
            <>
              <GroupedHeader>{t("audience.people")}</GroupedHeader>
              <GroupedList>
                {visible.map((person) => (
                  <GroupedRow
                    key={person.userId}
                    leading={<Face who={{ type: "person", id: person.userId }} size={26} live={false} />}
                    label={person.name}
                    checked={value.userIds.includes(person.userId)}
                    many
                    onPress={() => flip(person.userId)}
                  />
                ))}
              </GroupedList>
            </>
          ) : needle ? (
            <GroupedFooter>{t("common.noMatch", { q: query.trim() })}</GroupedFooter>
          ) : null}
          {value.userIds.length === 0 ? <GroupedFooter>{t("audience.dm.empty")}</GroupedFooter> : null}
        </>
      ) : null}
    </>
  );
}
