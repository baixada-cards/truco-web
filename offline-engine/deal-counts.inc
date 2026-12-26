// Inserted into the release evaluator. Accumulate physical multiplicity
// once per deal after integrating over every terminal policy outcome.
    void rank(Export& tree) {
        for(const auto& e:graph.edges) if(e.tag) {
            int p=e.tag-1;
            auto& pool=s[1-p].pools[e.b];
            (e.k%2==p?pool.wins:pool.losses)+=uint64_t(e.weight)*s[p].plan[e.a];
        }
        vector<unsigned> hist(1001);
        size_t offset=0;
        double mean=0;
        check(dealEnds.size()==tree.worlds.size(),"missing deal");
        for(size_t j=0;j<dealEnds.size();j++) {
            double v=0,mass=0;
            while(offset<dealEnds[j]){
                const auto& e=graph.edges[offset++];
                auto [a,b,w,z,tag]=e;
                // Tagged leaves include an informed final offer.
                if(!tag){
                    if(!s[0].plan[a]) continue;
                    double chance=double(s[0].plan[a])*s[1].plan[b];
                    mass+=chance;
                    v+=chance*u(0,z);
                }else{
                    int p=tag-1,k=2*(z/2)+p;
                    double parent=s[p].plan[a];
                    if(!parent) continue;
                    double fold=s[1-p].plan[b],call=s[1-p].plan[b+1];
                    if(fold+call==0) continue;
                    double bet=wager(e);
                    mass+=parent*(fold+call);
                    v+=bet*(fold*u(0,k)+call*u(0,z+2))+(parent-bet)*(fold+call)*u(0,z);
                }
            }
            check(abs(mass/(double(D)*D)-1)<1e-10,"deal mass");
            v/=mass;
            auto weight=tree.worlds[j].weight;
            mean+=v*weight;
            hist.at(size_t(v*1000+0.5))+=weight;
        }
        cout<<setprecision(17)<<mean/65252460;
        for(auto x:hist) cout<<" "<<x;
        cout<<endl;
    }
