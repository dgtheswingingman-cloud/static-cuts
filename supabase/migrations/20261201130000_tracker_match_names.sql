-- Tracker matching: the "same words" guard (20261201120000) was too strict
-- once the big trackers were stored; it threw out "36 Villainz" / "36
-- Villianz" and "144 (VOLTORB FLIP)" / "VOLTORB FLIP". Now a small spelling
-- slip in a long word is allowed (not "Drain" / "Draino"), and one title's
-- bracket can be the other's name.
create or replace function public.sc_words_subset(a text, b text) returns boolean
language plpgsql immutable set search_path to 'public', 'extensions' as $$
declare wa text[]; wb text[]; ia text; ib text; i int;
  tag text := '\m(v\d+|og|snippet|demo|cdq|feat|ft|prod)\M.*$|\m(v\d+|og|snippet|demo|cdq)\M';
begin
  wa := array_remove(regexp_split_to_array(regexp_replace(lower(regexp_replace(coalesce(a, ''), '\s*[\(\[].*$', '')), tag, ' ', 'g'), '[^[:alnum:]]+'), '');
  wb := array_remove(regexp_split_to_array(regexp_replace(lower(regexp_replace(coalesce(b, ''), '\s*[\(\[].*$', '')), tag, ' ', 'g'), '[^[:alnum:]]+'), '');
  if cardinality(wa) > 0 and wa <@ wb and wb <@ wa then return true; end if;
  if cardinality(wa) > 0 and cardinality(wa) = cardinality(wb) then
    for i in 1..cardinality(wa) loop
      if wa[i] <> wb[i] and not (length(wa[i]) >= 6 and length(wb[i]) >= 6 and left(wa[i], 3) = left(wb[i], 3) and levenshtein(wa[i], wb[i]) <= 2) then
        exit;
      end if;
      if i = cardinality(wa) then return true; end if;
    end loop;
  end if;
  ia := substring(a from '[\(\[]([^)\]]+)[\)\]]');
  ib := substring(b from '[\(\[]([^)\]]+)[\)\]]');
  if ia is not null and ia !~* '^\s*(feat|ft|prod|with|v\d+|og|snippet|demo|sample|instrumental|remix)' and sc_words_subset(ia, b) then return true; end if;
  if ib is not null and ib !~* '^\s*(feat|ft|prod|with|v\d+|og|snippet|demo|sample|instrumental|remix)' and sc_words_subset(a, ib) then return true; end if;
  return false;
end $$;
