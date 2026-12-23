/** Runs every item in order, also after one fails: a site, person or address whose work cannot be done now must not hold
 * up the others. The first failure is thrown once all have had their turn, so the run still counts as failed. */
export async function each<T>(items:Iterable<T>,run:(item:T)=>Promise<unknown>):Promise<void> {
 const failures:unknown[]=[]
 for(const item of items)try{await run(item)}catch(error){failures.push(error)}
 if(failures.length)throw failures[0]
}
