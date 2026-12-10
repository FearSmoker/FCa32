"""Extract league appearances from reviewed Wikimedia season tables in a raw snapshot."""

import argparse
import json
import re
from collections import defaultdict
from pathlib import Path
from urllib.parse import unquote, urlsplit

from bs4 import BeautifulSoup

from backfill_open_rosters import source_row, write_rows
from historical_players import roster_positions
from profiles import normalized

LEAGUE_HEADERS = {
    'division1', 'divisionone', 'firstdivision', 'footballeaguefirstdivision', 'footballeaguedivision1',
    'division1league', 'footballleaguefirstdivision', 'league', 'englishfirstdivision', 'laliga', 'liga',
    'ligue1', 'championnat', 'primera', 'primeradivision', 'ligadivision1', 'championnatded1', 'championnatdivision1',
}
APP_HEADERS = {'app', 'apps', 'appearances', 'games', 'matchs', 'matchsjoues', 'matches', 'pj', 'joues', 'mj'}
GOAL_HEADERS = {'g', 'gls', 'goals', 'b', 'buts', 'goles', 'butinscrit'}
PLAYER_HEADERS = {'player', 'name', 'joueur', 'nom', 'nombre', 'jugador'}
ROLE_HEADERS = {'pos', 'position', 'poste', 'positions'}
NATION_HEADERS = {'nat', 'nationality', 'nationalite', 'nacionalidad'}
FRENCH_CHAMPIONS = {1935: 'FC Sochaux', 1936: 'Racing Club de Paris', 1937: 'Olympique de Marseille',
                    1938: 'FC Sochaux', 1939: 'FC Sète', 1946: 'Lille OSC', 1947: 'CO Roubaix-Tourcoing',
                    1948: 'Olympique de Marseille', 1949: 'Stade de Reims', 1951: 'OGC Nice'}
REGISTERS = {
    'Marseille': ('marseille-players.html', 'Liste_des_joueurs_de_l%27Olympique_de_Marseille'),
    'Saint-Étienne': ('saint-etienne-players.html', 'Liste_des_joueurs_de_l%27AS_Saint-%C3%89tienne'),
    'Lyon': ('lyon-players.html', 'Liste_des_joueurs_de_l%27Olympique_lyonnais'),
    'Nantes': ('nantes-players.html', 'Liste_des_joueurs_du_FC_Nantes'),
    'Strasbourg': ('strasbourg-players.html', 'Liste_des_joueurs_du_Racing_Club_de_Strasbourg'),
}


def clean(cell):
    value = cell.get_text(' ', strip=True)
    return re.sub(r'\[[^\]]+\]', '', value).strip()


def expanded_rows(table):
    active = {}
    for row in table.find_all('tr'):
        if row.find_parent('table') is not table:
            continue
        cells = row.find_all(['th', 'td'], recursive=False)
        if not cells:
            continue
        columns = {}
        for col, (remaining, cell) in list(active.items()):
            columns[col] = cell
            if remaining == 1:
                del active[col]
            else:
                active[col] = remaining - 1, cell
        col = 0
        for cell in cells:
            while col in columns:
                col += 1
            across, down = (int(cell.get(key, 1)) for key in ('colspan', 'rowspan'))
            for offset in range(across):
                columns[col + offset] = cell
                if down > 1:
                    active[col + offset] = down - 1, cell
            col += across
        yield [columns.get(i) for i in range(max(columns) + 1)]


def number(text):
    text = text.replace('−', '-').strip()
    match = re.fullmatch(r'(\d+)(?:\s*[+(]\s*(\d+)\s*\)?)?', text)
    return sum(int(part) for part in match.groups() if part) if match else None


def header_positions(headers, keys):
    return [index for index, labels in enumerate(headers) if any(label in keys for label in labels)]


def table_source(table):
    caption = table.find('caption')
    text = clean(caption) if caption else ''
    header = table.find_previous(['h2','h3','h4'])
    return text or (clean(header) if header else '')


def heading_label(cell):
    icon = cell.find('img',alt=True)
    return normalized(clean(cell) or (icon['alt'] if icon else ''))


def player_link(cell):
    return next((link for link in cell.find_all('a', href=True) if clean(link)), None)


def linked_title(cell):
    link = player_link(cell)
    if link:
        title = unquote(urlsplit(link['href']).path).removeprefix('/wiki/').removeprefix('./')
        if ':' not in title:
            return title
    return ''


def position_label(role):
    return {'gardiendebut':'Gardien','milieudeterrain':'Milieu','portero':'GK',
            'defensa':'DF','centrocampista':'MF','delantero':'FW'}.get(normalized(role),role)


def french_squad_roles(soup):
    roles = {}
    for table in soup.select('table.sortable'):
        wrapper = table.find_parent('table')
        caption = wrapper.find('caption', recursive=False) if wrapper else None
        if not caption or not normalized(clean(caption)).startswith('effectif'):
            continue
        rows = list(expanded_rows(table))
        if not rows:
            continue
        fields = [heading_label(cell) if cell else '' for cell in rows[0]]
        if 'nom' not in fields or 'p' not in fields:
            continue
        player_col, role_col = fields.index('nom'), fields.index('p')
        for row in rows[1:]:
            if len(row) <= max(player_col, role_col) or not row[player_col] or not row[role_col]:
                continue
            title = linked_title(row[player_col])
            raw_role = clean(row[role_col])
            role = {'G': 'Gardien', 'D': 'Défenseur', 'M': 'Milieu', 'A': 'Attaquant'}.get(raw_role, raw_role)
            if title and roster_positions(role):
                roles[title] = role, raw_role
    return roles


def player_registers(raw_dir):
    registries=defaultdict(dict)
    for club,(filename,title) in REGISTERS.items():
        path=raw_dir/filename
        if not path.exists():
            continue
        soup=BeautifulSoup(path.read_bytes(),'html.parser')
        for table in soup.select('table.wikitable'):
            rows=list(expanded_rows(table))
            if not rows:
                continue
            fields=[normalized(clean(cell)) if cell else '' for cell in rows[0]]
            if 'joueur' not in fields or 'poste' not in fields:
                continue
            player_col,role_col=fields.index('joueur'),fields.index('poste')
            for row in rows[1:]:
                if len(row)<=max(player_col,role_col) or not row[player_col] or not row[role_col]:
                    continue
                token=linked_title(row[player_col])
                raw_role=clean(row[role_col])
                role=position_label(raw_role)
                if token and roster_positions(role):
                    registries[club][token]=(role,raw_role,'https://fr.wikipedia.org/wiki/'+title)
    return registries


def english_first_team(soup, source):
    heading = soup.find(['h2', 'h3'], string='Regular Football League First team')
    if not heading:
        heading = next((h for h in soup.find_all(['h2', 'h3'])
                        if normalized(clean(h)) == 'regularfootballleaguefirstteam'), None)
    next_table = heading.find_next('table') if heading else None
    table = next_table.find('table') if next_table else None
    if not table:
        return
    for row in expanded_rows(table):
        if len(row) != 3 or not row[2] or not (link := player_link(row[2])):
            continue
        total = re.search(r'(\d+) appearances? (?:at|in|as) (.*?)(?:[–—]|$)', clean(row[2]), re.IGNORECASE)
        if not total:
            continue
        raw_role = total[2].strip()
        role = re.sub(r'\b(left|right) and (?=right back|left back)', r'\1 back / ', raw_role.lower())
        role = re.sub(r'\b(left|right)\s*&\s*(?=right back|left back)', r'\1 back / ', role)
        role = re.sub(r'\s+(?:and|&)\s+', ' / ', role)
        role = 'Goalkeeper' if role == 'goal' else role
        if roster_positions(role, source['year'] - 1):
            yield source_row(source['year'] - 1, source['club'], clean(link), role, int(total[1]), None, source['url'],
                             source_id=f'wiki:en:{linked_title(row[2])}', country=clean(row[1]),
                             raw_position=raw_role, role_basis='season_role_profile')


def season_rows(source, path, registries):
    soup = BeautifulSoup(path.read_bytes(), 'html.parser')
    for reference in soup.select('sup.reference, sup.mw-ref, .sortkey, .mw-reflink-text, [data-sort-value] > span[style*="display:none"]'):
        reference.decompose()

    year, club, url = source['year'], source['club'], source['url']
    if club and source['league'] == 'premier-league':
        yield from english_first_team(soup, source)
    squad_roles = french_squad_roles(soup) if source['league'] == 'ligue-1' and club else {}
    squad_titles = {normalized(title): title for title in squad_roles}
    registry = next((register for key, register in registries.items() if club and key in club), {})
    for table in soup.select('table.wikitable'):
        rows = list(expanded_rows(table))
        headers = []
        caption = table_source(table)
        marseille_stats = normalized(caption) == normalized('Tableau des statistiques individuelles')
        for index,row in enumerate(rows[:4]):
            if not row or any(cell is None or (cell.name != 'th' and not (marseille_stats and index<2)) for cell in row):
                break
            headers.append([heading_label(cell) for cell in row])
        if not headers:
            continue

        fields = list(zip(*headers))
        player_cols = header_positions(fields, PLAYER_HEADERS)
        role_cols = header_positions(fields, ROLE_HEADERS)
        if len(player_cols) != 1 or len(role_cols) > 1 or not (role_cols or squad_roles or registry):
            continue

        league_columns = set(header_positions(fields, LEAGUE_HEADERS))
        club_name = club
        if not club and source['league'] == 'ligue-1':
            champion = FRENCH_CHAMPIONS.get(year)
            if not champion:
                continue
            # These league articles identify their champion's appearances table in the label above it.
            previous = table.find_previous('p')
            context = caption + (' '+clean(previous) if previous else '')
            token = {'FC Sochaux':'sochaux', 'Racing Club de Paris':'racing',
                     'Olympique de Marseille':'marseille', 'FC Sète':'sete', 'Lille OSC':'lille',
                     'CO Roubaix-Tourcoing':'roubaix', 'Stade de Reims':'reims', 'OGC Nice':'nice'}[champion]
            if token not in normalized(context):
                continue
            club_name = champion
            league_columns = set(range(len(fields)))
        if not club_name:
            continue

        app_cols = [index for index in header_positions(fields, APP_HEADERS) if index in league_columns]
        goal_cols = [index for index in header_positions(fields, GOAL_HEADERS) if index in league_columns]
        nation_cols = header_positions(fields, NATION_HEADERS)
        if len(app_cols) != 1 or len(goal_cols) > 1:
            continue

        player_col, app_col = player_cols[0], app_cols[0]
        next_rows = []
        for row in rows[len(headers):]:
            if len(row) < len(fields) or any(row[index] is None for index in (player_col, app_col)):
                continue
            name = clean(row[player_col])
            link = linked_title(row[player_col])
            # Resolve a mislinked statistics row against its own season's squad register.
            link = squad_titles.get(normalized(name), link)
            raw_role = clean(row[role_cols[0]]) if role_cols and row[role_cols[0]] else ''
            role, role_source = position_label(raw_role), ''
            if not roster_positions(role, year-1) and link in squad_roles:
                role, raw_role = squad_roles[link]
            if not roster_positions(role,year-1) and link in registry:
                role,raw_role,role_source=registry[link]
                name=player_link(row[player_col]).get('title') or link.replace('_',' ')
            apps = number(clean(row[app_col]))
            if not apps or not name or not roster_positions(role, year-1):
                continue
            goals = number(clean(row[goal_cols[0]])) if goal_cols and row[goal_cols[0]] else None
            country = clean(row[nation_cols[0]]) if len(nation_cols)==1 and row[nation_cols[0]] else ''
            if link:
                language = urlsplit(url).netloc.split('.')[0]
                identity = f'wiki:{language}:{link}'
            else:
                identity = ''
            next_rows.append(source_row(year-1, club_name, name, role, apps, goals, url,
                source_id=identity, country=country, raw_position=raw_role, role_source=role_source,
                role_basis='recorded_career_role' if role_source else 'season_role_profile'))
        if next_rows:
            yield from next_rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('raw_dir',type=Path)
    parser.add_argument('out',type=Path)
    args=parser.parse_args()
    aggregate=defaultdict(dict)
    registries=player_registers(args.raw_dir)
    for source in json.loads((args.raw_dir/'sources.json').read_text()):
        src=args.raw_dir/source['file']
        if not src.exists():
            continue
        for row in season_rows(source,src,registries):
            key=(row['year'],row['club'],normalized(row['player']))
            aggregate[source['league']].setdefault(key,row)
    reviewed = args.raw_dir / 'career-totals.json'
    if reviewed.exists():
        for entry in json.loads(reviewed.read_text()):
            league = entry['league']
            row = source_row(**{key: value for key, value in entry.items() if key != 'league'},
                             role_basis='recorded_career_role')
            key = row['year'], row['club'], normalized(row['player'])
            aggregate[league].setdefault(key, row)
    args.out.mkdir(exist_ok=True,parents=True)
    for league,rows in aggregate.items():
        target=args.out/f'{league}.wiki.csv'
        write_rows(target,rows.values())
        print(league,len(rows),'player records across',len({row['year'] for row in rows.values()}),'seasons',flush=True)


if __name__=='__main__':
    main()
