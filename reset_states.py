import sqlite3
conn = sqlite3.connect(r'C:\Users\l00511986\AppData\Roaming\repoharbor\repoharbor.db')
c = conn.cursor()
c.execute("UPDATE sync_items SET current_state='idle'")
conn.commit()
print(f'Updated {c.rowcount} rows')
c.execute("SELECT id, item_type, current_state FROM sync_items")
for row in c.fetchall():
    print(f'  {row[0][:8]}... - {row[1]} - {row[2]}')
conn.close()
